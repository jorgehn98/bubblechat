import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { markdownText } from "../../../src/markdown/text";
import { ApiError, isUnauthorized, type WidgetApi } from "../api/client";
import { MAX_TURN_CHARS, type HistoryMessage, type PublicStatus } from "../api/types";
import { type Messages, messagesFor, statusMessage } from "../i18n/messages";
import type { SessionStore } from "./session-store";

export type ChatItem =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "assistant"; text: string; streaming?: boolean; incomplete?: boolean }
  /** A failure; `retry` is the visitor text to send again, when there is one. Gone with the next turn. */
  | { id: number; kind: "error"; text: string; retry?: string };

/**
 * idle: never opened in this page. status: the bot is not active (message, no field).
 * failed: the chat could not start (session or history).
 */
export type ChatPhase = "idle" | "loading" | "ready" | "status" | "failed";

/** Why a `failed` chat did not start, and whether trying again can already work. */
export type StartFailure = { text: string; retry: boolean };

/** Something a screen reader must hear once; `spoken` is set by the region that read it. */
export type Notice = { text: string; spoken?: boolean };

type Options = {
  api: WidgetApi;
  store: SessionStore;
  appearanceId: string;
  /** The language of the interface: new sessions and turns are asked in it. */
  language: string;
  t: Messages;
};

class StreamError extends Error {}

/** How far the visitor's clock may run ahead of the server's before a stored message no longer reads as this turn's. */
const CLOCK_SKEW_MS = 60_000;

let nextId = 0;
const newId = () => ++nextId;

const fromHistory = (message: HistoryMessage): ChatItem =>
  message.role === "user"
    ? { id: newId(), kind: "user", text: message.text }
    : { id: newId(), kind: "assistant", text: message.text, ...(message.complete ? {} : { incomplete: true }) };

export function useChat({ api, store, appearanceId, language, t }: Options) {
  const [phase, setPhase] = useState<ChatPhase>("idle");
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<StartFailure>({ text: t.startError, retry: true });
  const [remembered, setRemembered] = useState(false);
  const [remembering, setRemembering] = useState(false);
  const [canRemember, setCanRemember] = useState(() => store.canPersist());
  const rememberingRef = useRef(false);
  // A new object each time, so the same text is heard again.
  const announce = (text: string) => setNotice({ text });
  // Refs: async flows must see the latest values, not the render they started in.
  const tokenRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  // Counts the conversations the visitor has left: a turn of an earlier one must not touch this one.
  const epochRef = useRef(0);
  const stopTurnRef = useRef<(() => void) | null>(null);
  // True while the pending start must open a new conversation: a failed fresh start or renewal retries
  // in clean, never reading another tab's remembered conversation.
  const pendingFreshRef = useRef(false);
  // The interface's language now: a conversation that starts after an await takes the language picked meanwhile.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  }, [language]);

  const showStatus = (next: PublicStatus, words = t) => {
    setStatus(next);
    setPhase("status");
    announce(statusMessage(next, words));
  };

  const patch = (id: number, change: (item: ChatItem) => ChatItem | null) =>
    setItems((list) => list.flatMap((item) => (item.id === id ? (change(item) ?? []) : [item])));

  /**
   * Creates a conversation; false when the bot is not active (its status is shown) or when the visitor left
   * the conversation that asked for it, so a late answer opens no second session.
   */
  async function newSession(epoch: number, sessionLanguage = languageRef.current): Promise<boolean> {
    const session = await api.session({ appearanceId, language: sessionLanguage });
    if (epochRef.current !== epoch) return false;
    if (!session.token) {
      showStatus(session.status);
      return false;
    }
    tokenRef.current = session.token;
    store.write({ token: session.token, expiresAt: session.expiresAt });
    setRemembered(false);
    return true;
  }

  /**
   * First open in this page: resume the tab's conversation or create one. True when the chat is ready.
   * `startLanguage` is the interface's unless a new conversation changes it (it re-detects).
   */
  async function start(startLanguage?: string, fresh = false): Promise<boolean> {
    // The texts of the language the conversation starts in, not of the render that called it.
    const words = startLanguage === undefined || startLanguage === language ? t : messagesFor(startLanguage);
    setPhase("loading");
    announce(words.loading);
    try {
      if (fresh || pendingFreshRef.current) {
        // A fresh start or the retry of a failed one never reads the store: another tab may have remembered a conversation.
        pendingFreshRef.current = true;
        setRemembered(false);
      } else {
        const saved = store.read();
        setRemembered(saved ? store.isRemembered(saved.token) : false);
        if (saved) {
          try {
            const history = await api.history(saved.token);
            tokenRef.current = saved.token;
            pendingFreshRef.current = false;
            if (history.status.state !== "active") {
              showStatus(history.status, words);
              return false;
            }
            setItems(history.messages.map(fromHistory));
            setPhase("ready");
            return true;
          } catch (error) {
            if (!isUnauthorized(error)) throw error;
            store.clear(saved.token);
            setRemembered(false);
          }
        }
        // No resumable conversation: the retry after a failed creation must not pick up a stored one either.
        pendingFreshRef.current = true;
      }
      // A new conversation passes its language; otherwise the interface's when asking, so one picked meanwhile counts.
      if (!(await newSession(epochRef.current, startLanguage))) return false;
      pendingFreshRef.current = false;
      setPhase("ready");
      return true;
    } catch (error) {
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        showStatus(inactive, words);
        return false;
      }
      const limited = error instanceof ApiError && error.httpStatus === 429;
      const text = limited ? words.startLimited(error.retryAfter) : words.startError;
      const wait = limited ? error.retryAfter : undefined;
      setFailure({ text, retry: !wait });
      // A retry before the server's wait is over would only be refused again.
      if (wait) setTimeout(() => setFailure({ text: words.startError, retry: true }), wait * 1000);
      setPhase("failed");
      announce(text);
      return false;
    }
  }

  /**
   * Leaves the conversation, even with a reply still coming, and opens a new one. The old one stays
   * on the server; the visitor just stops seeing it. A refused start (rate limit) shows its wait.
   * A picked language lasts as long as its conversation: `nextLanguage` is the one detected again,
   * or undefined to keep the interface's.
   */
  async function restart(nextLanguage?: Promise<string | undefined>): Promise<void> {
    const epoch = ++epochRef.current;
    stopTurnRef.current?.();
    stopTurnRef.current = null;
    busyRef.current = false;
    setBusy(false);
    // Only this conversation's entries are retired; another tab's remembered conversation stays.
    if (tokenRef.current !== null) store.clear(tokenRef.current);
    store.choose(undefined);
    setRemembered(false);
    pendingFreshRef.current = true;
    tokenRef.current = null;
    setItems([]);
    setStatus(null);
    setPhase("loading");
    const startLanguage = (await nextLanguage) ?? languageRef.current;
    if (epochRef.current !== epoch) return;
    // A new conversation never resumes whatever is stored: it opens a fresh session without reading the store.
    if (await start(startLanguage, true)) announce(messagesFor(startLanguage).restarted);
  }

  /** Shows and announces a failure that has nothing to retry; it goes away with the next turn. */
  function notify(text: string): void {
    setItems((list) => [...list, { id: newId(), kind: "error", text }]);
    announce(text);
  }

  /**
   * What the server holds after a broken turn: the visitor's message, and its answer if one was stored.
   * Undefined when the history cannot be read. The server stores the message before it answers, and
   * the answer even when the connection broke, so a broken stream says nothing about either.
   * Only what the server stored since `sentAt` counts: the same text sent before is not this turn.
   */
  async function readStored(text: string, sentAt: number): Promise<{ visitor: boolean; answer?: HistoryMessage } | undefined> {
    const fresh = (message: HistoryMessage) => Date.parse(message.at) >= sentAt - CLOCK_SKEW_MS;
    try {
      const { messages } = await api.history(tokenRef.current ?? "");
      const [visitor, answer] = messages.slice(-2);
      if (answer?.role === "assistant" && visitor?.role === "user" && visitor.text === text && fresh(visitor)) return { visitor: true, answer };
      const last = messages.at(-1);
      // An answer too long for the history to carry the question with it is the only message returned.
      if (messages.length === 1 && last?.role === "assistant" && fresh(last)) return { visitor: true, answer: last };
      return { visitor: last?.role === "user" && last.text === text && fresh(last) };
    } catch {
      return undefined;
    }
  }

  async function runTurn(text: string, replyId: number, epoch: number): Promise<void> {
    let received = "";
    const sentAt = Date.now();
    const abort = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stop = () => {
      abort.abort();
      reader?.cancel().catch(() => {});
    };
    stopTurnRef.current = stop;
    let activeEpoch = epoch;
    const turn = () => api.turn(tokenRef.current ?? "", { text, language }, abort.signal);
    try {
      let body: ReadableStream<Uint8Array>;
      try {
        body = await turn();
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
        // Expired or foreign token: start a fresh conversation and retry once. Not if the visitor already left it.
        if (epochRef.current !== activeEpoch) return;
        const failedToken = tokenRef.current;
        if (failedToken === null) return;
        // The renewal retires X and starts one shared replacement; a pending persistence renewal reuses it.
        const renewed = await renewSession(failedToken, true);
        if (!renewed.ok) return;
        activeEpoch = renewed.epoch;
        body = await turn();
      }

      reader = body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
        const sofar = received;
        patch(replyId, (item) => ({ ...item, text: sofar }));
      }
      if (epochRef.current !== activeEpoch) return;
      received += decoder.decode();
      // A clean end with no text is a failed generation, not an empty answer.
      if (!received) throw new StreamError("empty reply");
      const reply = received;
      patch(replyId, () => ({ id: replyId, kind: "assistant", text: reply }));
      // Only the whole reply, once: announcing each chunk would talk over itself.
      announce(markdownText(reply));
    } catch (error) {
      if (epochRef.current !== activeEpoch) return;
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        patch(replyId, () => null);
        return showStatus(inactive);
      }
      // Refused before the visitor's message was stored: nothing to look up.
      const refused = error instanceof ApiError && (error.httpStatus === 429 || error.httpStatus === 401);
      const stored = refused ? { visitor: false } : await readStored(text, sentAt);
      if (epochRef.current !== activeEpoch) return;
      if (stored?.answer) {
        // Stored already: show it as the history would, and never offer to pay for it twice.
        const { text: answer, complete } = stored.answer;
        patch(replyId, () => ({ id: replyId, kind: "assistant", text: answer, ...(complete ? {} : { incomplete: true }) }));
        return announce(complete ? markdownText(answer) : t.incomplete);
      }
      const partial = received;
      patch(replyId, () => (partial ? { id: replyId, kind: "assistant", text: partial, incomplete: true } : null));
      const message =
        error instanceof ApiError && error.httpStatus === 429 ? t.rateLimited(error.retryAfter) : stored?.visitor === false ? t.error : t.noAnswer;
      setItems((list) => [...list, { id: newId(), kind: "error", text: message, retry: text }]);
      announce(partial ? `${t.incomplete}. ${message}` : message);
    } finally {
      if (stopTurnRef.current === stop) {
        stopTurnRef.current = null;
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  /**
   * Sends a visitor message; false if it was not accepted (empty, too long or a
   * reply in progress). A retry (`retryOf`) does not repeat the visitor's bubble.
   */
  function send(raw: string, retryOf?: number): boolean {
    const text = raw.trim();
    if (!text || text.length > MAX_TURN_CHARS || busyRef.current || phase !== "ready") return false;
    busyRef.current = true;
    setBusy(true);
    announce(t.typing);
    const replyId = newId();
    const reply: ChatItem = { id: replyId, kind: "assistant", text: "", streaming: true };
    // Older failures go away with the new turn: their retry would resend stale text.
    setItems((list) => {
      const kept = list.filter((item) => item.kind !== "error");
      return retryOf === undefined ? [...kept, { id: newId(), kind: "user", text }, reply] : [...kept, reply];
    });
    const epoch = epochRef.current;
    void runTurn(text, replyId, epoch);
    return true;
  }

  /**
   * Replaces a session that ended (401 or a confirmed past expiry) with a fresh 24-hour, unremembered one.
   * Invalidates the previous generation (pending turns, streams and persistence replies), drops the
   * rejected token, stops the turn, clears the history and shows loading before a single new session.
   * A failure leaves the chat in the normal failed state with its retry, never using the old token.
   */
  async function renewSession(failedToken: string, preserveTurn = false): Promise<{ ok: true; epoch: number } | { ok: false }> {
    if (tokenRef.current !== failedToken) return { ok: false };
    const epoch = ++epochRef.current;
    pendingFreshRef.current = true;
    if (!preserveTurn) {
      stopTurnRef.current?.();
      stopTurnRef.current = null;
      busyRef.current = false;
      setBusy(false);
      setItems([]);
      setStatus(null);
      setPhase("loading");
      announce(t.loading);
    }
    // Retire X before the first await: no other flow may renew it or reuse it while this one opens a session.
    store.clear(failedToken);
    tokenRef.current = null;
    setRemembered(false);
    try {
      const opened = await newSession(epoch, languageRef.current);
      if (!opened || epochRef.current !== epoch) return { ok: false };
      pendingFreshRef.current = false;
      setPhase("ready");
      return { ok: true, epoch };
    } catch (error) {
      if (epochRef.current !== epoch) return { ok: false };
      if (preserveTurn) {
        setItems([]);
        setStatus(null);
        stopTurnRef.current = null;
        busyRef.current = false;
        setBusy(false);
      }
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        showStatus(inactive);
        return { ok: false };
      }
      const limited = error instanceof ApiError && error.httpStatus === 429;
      const text = limited ? t.startLimited(error.retryAfter) : t.startError;
      const wait = limited ? error.retryAfter : undefined;
      setFailure({ text, retry: !wait });
      if (wait) setTimeout(() => setFailure({ text: t.startError, retry: true }), wait * 1000);
      setPhase("failed");
      announce(text);
      return { ok: false };
    }
  }

  /** Applies a new public config to the store before any language choice, reconciling the opt-in state. */
  function applyConfig(persistence?: { days: number }): void {
    store.configure(persistence);
    setCanRemember(store.canPersist());
    setRemembered(store.isRemembered(tokenRef.current ?? undefined));
  }

  /** The visitor picked a language: only this conversation's stored entry gets it. */
  function chooseLanguage(next: string | undefined): void {
    store.choose(next, tokenRef.current ?? undefined);
  }

  /**
   * Visitor's opt-in for persistent storage: asks the server for the new fixed expiry, and only moves
   * the entry of this conversation (or updates its expiry) after the server answers. Unticking removes
   * localStorage for this token synchronously, before awaiting the server, and always retires it even
   * if the request fails. A 401 or a confirmed past expiry ends the session and opens a fresh 24-hour one.
   */
  async function remember(on: boolean): Promise<void> {
    if (rememberingRef.current) return;
    const token = tokenRef.current;
    if (token === null) return;
    rememberingRef.current = true;
    setRemembering(true);
    const epoch = epochRef.current;
    // The gesture retires localStorage immediately: closing the page before the POST finishes must not
    // leave a persistent identifier behind.
    if (!on) {
      store.unremember(token);
      setRemembered(false);
    }
    try {
      let expiresAt: string;
      try {
        ({ expiresAt } = await api.persistence(token, { remember: on }));
      } catch (error) {
        if (epochRef.current !== epoch) return;
        if (isUnauthorized(error)) {
          if (tokenRef.current === token) {
            const renewed = await renewSession(token);
            if (renewed.ok) announce(on ? t.rememberFailed : t.forgotten);
          }
          return;
        }
        if (on) {
          announce(t.rememberFailed);
          return;
        }
        store.remember(false, token);
        setRemembered(false);
        announce(t.forgotten);
        return;
      }
      if (epochRef.current !== epoch) return;
      const parsedExpiry = Date.parse(expiresAt);
      if (!Number.isFinite(parsedExpiry) || parsedExpiry <= Date.now()) {
        if (tokenRef.current === token) {
          const renewed = await renewSession(token);
          if (renewed.ok) announce(on ? t.rememberFailed : t.forgotten);
        }
        return;
      }
      if (on) {
        if (!store.remember(true, token, expiresAt)) {
          // localStorage could not take it: undo the server extension so no long-lived token remains.
          try {
            await api.persistence(token, { remember: false });
          } catch {
            // The token keeps its 24-hour default or the extension, but is not stored in the browser.
          }
          if (epochRef.current === epoch) announce(t.rememberFailed);
          return;
        }
        setRemembered(true);
        announce(t.remembered);
        return;
      }
      store.remember(false, token, expiresAt);
      setRemembered(false);
      announce(t.forgotten);
    } finally {
      rememberingRef.current = false;
      setRemembering(false);
    }
  }

  return { phase, status, items, busy, notice, failure, remembered, remembering, canRemember, start, send, restart, remember, notify, applyConfig, chooseLanguage };
}

export type Chat = ReturnType<typeof useChat>;
