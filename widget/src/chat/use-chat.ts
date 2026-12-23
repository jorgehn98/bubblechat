import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { markdownText } from "../../../src/markdown/text";
import { ApiError, isUnauthorized, type WidgetApi } from "../api/client";
import { MAX_TURN_CHARS, type ApiErrorBody, type FeedbackValue, type HistoryMessage, type PublicStatus } from "../api/types";
import { type Messages, messagesFor, statusMessage } from "../i18n/messages";
import { replyEpilogue, replyText } from "./epilogue";
import type { SessionStore } from "./session-store";

export type ChatItem =
  | { id: number; kind: "user"; text: string }
  | {
      id: number;
      kind: "assistant";
      text: string;
      streaming?: boolean;
      /** The server is still writing it, but its text only comes whole, at the end. */
      waiting?: boolean;
      incomplete?: boolean;
      /** The server's opaque reference, present only when the answer is stored and can be rated. */
      ref?: string;
      feedback?: FeedbackValue | null;
      feedbackSaving?: boolean;
      feedbackError?: "retry" | "unavailable";
    }
  /** A failure; `retry` is the visitor's message to send again, when there is one. Gone with the next turn. */
  | { id: number; kind: "error"; text: string; retry?: Send };

/**
 * A message of the visitor as the server tells them apart (docs/widget-api.md, «Repeating a send»): repeating `id` and
 * `attempt` gets what became of it, never a second answer; only a higher `attempt` asks for another one.
 */
export type Send = {
  id: string;
  text: string;
  /** The last one sent, or accepted as far as the server has said (0: none yet); a retry asks for the next. */
  attempt: number;
};

/**
 * idle: never opened in this page. status: the bot is not active (message, no field).
 * failed: the chat could not start (session or history).
 */
export type ChatPhase = "idle" | "loading" | "ready" | "status" | "failed";

/** Why a `failed` chat did not start; `wait` holds the seconds before trying again can work, until they pass. */
export type StartFailure = { limited: boolean; wait?: number };

function startFailure(error: unknown): StartFailure {
  const limited = error instanceof ApiError && error.httpStatus === 429;
  return { limited, wait: (limited && error.retryAfter) || undefined };
}

/** Composed where it is shown, so it follows a language picked afterwards. */
export const startFailureText = ({ limited, wait }: StartFailure, t: Messages) => (limited ? t.startLimited(wait) : t.startError);

/** Something a screen reader must hear once; `spoken` is set by the region that read it. */
export type Notice = { text: string; spoken?: boolean };

type Options = {
  api: WidgetApi;
  store: SessionStore;
  appearanceId: string;
  /** The language of the interface: new sessions and turns are asked in it. */
  language: string;
  t: Messages;
  /** The server answered the first visitor message of a conversation. */
  onConversationStarted?: () => void;
  /** The server created the conversation's contact (lead) in a turn that ended cleanly. */
  onContactSaved?: () => void;
};

class StreamError extends Error {}

/** The longest wait, in seconds, before asking again for a send whose turn is running. */
const MAX_WAIT_SECONDS = 15;

let nextId = 0;
const newId = () => ++nextId;

/** 32 hexadecimal characters. Not `crypto.randomUUID`, which a page served over http does not have. */
const newSendId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const fromHistory = (message: HistoryMessage): ChatItem =>
  message.role === "user"
    ? { id: newId(), kind: "user", text: message.text }
    : {
        id: newId(),
        kind: "assistant",
        text: message.text,
        ...(message.complete ? {} : { incomplete: true }),
        ...(message.ref === undefined ? {} : { ref: message.ref }),
        feedback: message.feedback ?? null,
      };

/** The retry a stored conversation ends with: its last question has no answer, or an incomplete one. */
function pendingSend(messages: HistoryMessage[]): Send | undefined {
  const last = messages.at(-1);
  if (!last || (last.role === "assistant" && (last.complete || last.sendId === undefined))) return undefined;
  const question = last.role === "user" ? last : messages.find(({ role, sendId }) => role === "user" && sendId === last.sendId);
  if (!question) return undefined;
  const { text, sendId, attempt = 1 } = question;
  // A question stored without a send can only be asked again as a new one.
  return sendId === undefined ? { id: newSendId(), text, attempt: 0 } : { id: sendId, text, attempt };
}

export function useChat({ api, store, appearanceId, language, t, onConversationStarted, onContactSaved }: Options) {
  const [phase, setPhase] = useState<ChatPhase>("idle");
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const itemsRef = useRef(items);
  useLayoutEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<StartFailure>({ limited: false });
  const [remembered, setRemembered] = useState(false);
  const [remembering, setRemembering] = useState(false);
  const [canRemember, setCanRemember] = useState(() => store.canPersist());
  const rememberingRef = useRef(false);
  // A new object each time, so the same text is heard again.
  const announce = (text: string) => setNotice({ text });
  // Refs: async flows must see the latest values, not the render they started in.
  const tokenRef = useRef<string | null>(null);
  // Tokens the server has refused or ended: a history that was on its way must not bring one back.
  const retiredRef = useRef(new Set<string>());
  const busyRef = useRef(false);
  // Counts the conversations the visitor has left: a turn of an earlier one must not touch this one.
  const epochRef = useRef(0);
  const stopTurnRef = useRef<(() => void) | null>(null);
  // True while the pending start must open a new conversation: a failed fresh start or renewal retries
  // in clean, never reading another tab's remembered conversation.
  const pendingFreshRef = useRef(false);
  // Items with a rating request in flight: a second press in the same render is ignored.
  const feedbackPendingRef = useRef(new Set<number>());
  // Per conversation: the page hears of each once (a resumed one with messages has started already).
  const startedRef = useRef(false);
  const contactRef = useRef(false);
  // The interface's language now: a conversation that starts after an await takes the language picked meanwhile.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  }, [language]);
  // Taken away by the page: the turn stops as when the page closes, and asks the server nothing more.
  useLayoutEffect(
    () => () => {
      epochRef.current += 1;
      stopTurnRef.current?.();
    },
    [],
  );

  const showStatus = (next: PublicStatus, words = t) => {
    setStatus(next);
    setPhase("status");
    announce(statusMessage(next, words));
  };

  /** The chat could not start: why, and the retry once it can work. */
  function failStart(error: unknown, words = t): void {
    const reason = startFailure(error);
    const { wait } = reason;
    setFailure(reason);
    // A retry before the server's wait is over would only be refused again.
    if (wait) setTimeout(() => setFailure({ limited: false }), wait * 1000);
    setPhase("failed");
    announce(startFailureText(reason, words));
  }

  const patch = (id: number, change: (item: ChatItem) => ChatItem | null) =>
    setItems((list) => list.flatMap((item) => (item.id === id ? (change(item) ?? []) : [item])));

  /** Fills the reply's bubble. What an earlier attempt left of the same answer stays on screen until then. */
  const write = (replyId: number, reply: { text: string; streaming?: boolean; incomplete?: boolean; ref?: string }) =>
    setItems((list) => {
      const question = list.map((item) => item.kind).lastIndexOf("user");
      return list.flatMap((item, index) => {
        if (item.id === replyId) return [{ id: replyId, kind: "assistant" as const, ...reply }];
        return item.kind === "assistant" && index > question ? [] : [item];
      });
    });

  /** The server refused or ended this token: it is never sent again. Another conversation's stored entry stays. */
  function retire(token: string): void {
    retiredRef.current.add(token);
    store.clear(token);
    if (tokenRef.current !== token) return;
    tokenRef.current = null;
    setRemembered(false);
  }

  /**
   * Creates a conversation; false when the bot is not active (its status is shown) or when the visitor left
   * the conversation that asked for it, so a late answer opens no second session.
   */
  async function newSession(epoch: number, sessionLanguage = languageRef.current): Promise<boolean> {
    const session = await api.session({ appearanceId, language: sessionLanguage });
    if (epochRef.current !== epoch) return false;
    if (!session.token) {
      showStatus(session.status, messagesFor(sessionLanguage));
      return false;
    }
    tokenRef.current = session.token;
    startedRef.current = false;
    contactRef.current = false;
    store.write({ token: session.token, expiresAt: session.expiresAt });
    setRemembered(false);
    return true;
  }

  /**
   * Shows the conversation of `token` as the server holds it, and returns its messages; undefined when the bot is
   * not active (its status is shown) or the visitor left meanwhile. Rejects when the history cannot be read.
   */
  async function resume(token: string, resumeLanguage: string, words: Messages): Promise<HistoryMessage[] | undefined> {
    const epoch = epochRef.current;
    const history = await api.history(token, resumeLanguage);
    if (epochRef.current !== epoch) return undefined;
    if (retiredRef.current.has(token)) throw new ApiError(401, undefined, undefined);
    tokenRef.current = token;
    pendingFreshRef.current = false;
    if (history.status.state !== "active") {
      showStatus(history.status, words);
      return undefined;
    }
    const list = history.messages.map(fromHistory);
    const retry = pendingSend(history.messages);
    if (retry) {
      list.push({ id: newId(), kind: "error", text: words.noAnswer, retry });
      announce(words.noAnswer);
    }
    setItems(list);
    // Any message means it started: an answer too long for the history comes back without its question.
    startedRef.current = history.messages.length > 0;
    contactRef.current = false;
    return history.messages;
  }

  /**
   * First open in this page: resume the tab's conversation or create one. True when the chat is ready.
   * `startLanguage` is the interface's unless a new conversation changes it (it re-detects).
   */
  async function start(startLanguage?: string, fresh = false): Promise<boolean> {
    // The texts of the language the conversation starts in, not of the render that called it.
    const words = startLanguage === undefined || startLanguage === language ? t : messagesFor(startLanguage);
    setPhase("loading");
    // What a status left painted may have been refused, or belong to a conversation that is no longer there.
    setItems([]);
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
            if (!(await resume(saved.token, startLanguage ?? languageRef.current, words))) return false;
            setPhase("ready");
            return true;
          } catch (error) {
            if (!isUnauthorized(error)) throw error;
            retire(saved.token);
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
      failStart(error, words);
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
   * Sends one message and sees it through. After anything that leaves its fate unknown (a cut, a failed request, a
   * `5xx`) it repeats the same attempt once: the server answers with what became of it, or takes it if it never
   * arrived. It never asks for another attempt: only the visitor does, so one press starts one answer at most in a
   * conversation, also when the browser sends copies of the request that nobody here hears of.
   */
  async function runTurn(message: Send, replyId: number, epoch: number): Promise<void> {
    const abort = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stop = () => {
      abort.abort();
      reader?.cancel().catch(() => {});
    };
    stopTurnRef.current = stop;
    let activeEpoch = epoch;
    const left = () => epochRef.current !== activeEpoch;
    // What this turn has written in the reply's bubble.
    let shown = "";
    // No request of this press is known to have started an answer. Only then does it go on by itself, once, to a new
    // conversation, where the server cannot tell that it has already answered this attempt.
    let clean = true;
    let repeated = false;
    let waits = 0;

    const receive = async (token: string): Promise<void> => {
      const { stream, ref } = await api.turn(token, { text: message.text, language, epilogue: true, sendId: message.id, attempt: message.attempt }, abort.signal);
      if (left()) return;
      // The 200 is the server taking the message: the conversation exists for the page from here on.
      if (!startedRef.current) {
        startedRef.current = true;
        onConversationStarted?.();
      }
      let received = "";
      reader = stream.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (left()) return;
        if (done) break;
        received += decoder.decode(value, { stream: true });
        const sofar = replyText(received);
        if (!sofar.trim()) continue;
        shown = sofar;
        write(replyId, { text: sofar, streaming: true });
      }
      received += decoder.decode();
      const reply = replyText(received);
      // A clean end with no text is a failed generation, not an empty answer.
      if (!reply.trim()) throw new StreamError("empty reply");
      write(replyId, { text: reply, ...(ref === null ? {} : { ref }) });
      // Only the whole reply, once: announcing each chunk would talk over itself.
      announce(markdownText(reply));
      // Read only now: a body that broke may hold half an epilogue.
      if (replyEpilogue(received).contact === "created" && !contactRef.current) {
        contactRef.current = true;
        onContactSaved?.();
      }
    };

    /**
     * The turn ends without its whole answer: what there is of it stays, with the reason and the retry. The server may
     * know the last attempt and hold more of the answer; a part already on screen keeps its rating.
     */
    const giveUp = (reason: string, { attempt = message.attempt, answer = { text: shown } }: Pick<ApiErrorBody, "attempt" | "answer"> = {}) => {
      const onScreen = answer.ref !== undefined && itemsRef.current.some((item) => item.kind === "assistant" && item.ref === answer.ref);
      if (answer.text && !onScreen) write(replyId, { ...answer, incomplete: true });
      else patch(replyId, () => null);
      setItems((list) => [...list, { id: newId(), kind: "error", text: reason, retry: { ...message, attempt } }]);
      announce(answer.text ? `${t.incomplete}. ${reason}` : reason);
    };

    try {
      for (;;) {
        if (tokenRef.current === null) {
          if (!clean) return giveUp(t.noAnswer);
          clean = false;
          const next = await renewSession(null, replyId);
          if (!next.ok) return next.failure === undefined ? patch(replyId, () => null) : giveUp(next.failure);
          activeEpoch = next.epoch;
        }
        const token = tokenRef.current;
        if (token === null) return;
        try {
          return await receive(token);
        } catch (error) {
          if (left()) return;
          const refusal = error instanceof ApiError ? error : undefined;
          if (refusal?.httpStatus === 401) {
            retire(token);
            continue;
          }
          if (refusal?.httpStatus === 409) {
            const { publicStatus, body } = refusal;
            if (publicStatus) {
              patch(replyId, () => null);
              return showStatus(publicStatus);
            }
            switch (body?.error?.code) {
              case "in_progress": {
                // What runs may be a copy of this very request that the browser sent.
                clean = false;
                const seconds = Math.min(2 ** ++waits, MAX_WAIT_SECONDS);
                patch(replyId, (item) => (item.kind === "assistant" ? { ...item, waiting: true } : item));
                await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
                if (left()) return;
                repeated = false;
                continue;
              }
              case "retry_required":
                return giveUp(t.noAnswer, body);
              case "superseded":
                try {
                  const last = (await resume(token, language, t))?.at(-1);
                  if (last?.role === "assistant" && last.complete) announce(markdownText(last.text));
                  return;
                } catch (unread) {
                  if (left()) return;
                  if (isUnauthorized(unread)) {
                    retire(token);
                    return void (await renewSession(null));
                  }
                  // A limit here is on reading, not on the visitor's messages.
                  const wait = unread instanceof ApiError ? unread.retryAfter : undefined;
                  return giveUp(wait === undefined ? t.noAnswer : t.noAnswerYet(wait));
                }
            }
          } else if (!repeated && (!refusal || refusal.httpStatus >= 500)) {
            repeated = true;
            clean = false;
            continue;
          }
          return giveUp(refusal?.httpStatus === 429 ? t.rateLimited(refusal.retryAfter) : t.noAnswer);
        }
      }
    } finally {
      if (stopTurnRef.current === stop) {
        stopTurnRef.current = null;
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  /**
   * Rates one stored assistant message, or removes its rating when the same value is pressed again. The UI updates
   * at once and reverts with an error note and an announcement if the request fails; a late answer from an earlier
   * conversation is ignored.
   */
  async function rate(id: number, value: FeedbackValue): Promise<void> {
    const token = tokenRef.current;
    const current = itemsRef.current.find((item) => item.id === id);
    if (current?.kind !== "assistant" || !current.ref || current.feedbackSaving || current.feedbackError === "unavailable" || feedbackPendingRef.current.has(id)) return;
    if (token === null) {
      patch(id, (item) => (item.kind === "assistant" ? { ...item, feedbackError: "unavailable" } : item));
      return announce(t.feedbackUnavailable);
    }
    const ref = current.ref;
    const previous = current.feedback ?? null;
    const next = previous === value ? null : value;
    const epoch = epochRef.current;
    feedbackPendingRef.current.add(id);
    setItems((list) =>
      list.map((item) => (item.id === id && item.kind === "assistant" ? { ...item, feedback: next, feedbackSaving: true, feedbackError: undefined } : item)),
    );
    // A renewal replaced the conversation while the rating was in flight: revoke the optimistic vote and
    // disable the rating, because the answer's reference belongs to the previous conversation.
    const abandon = () => {
      if (!itemsRef.current.some((item) => item.id === id && item.kind === "assistant")) return;
      patch(id, (item) =>
        item.kind === "assistant"
          ? { ...item, feedback: previous, feedbackSaving: false, feedbackError: "unavailable" }
          : item,
      );
      announce(t.feedbackUnavailable);
    };
    try {
      await api.feedback(token, { ref, value: next });
      if (epochRef.current !== epoch) {
        abandon();
        return;
      }
      patch(id, (item) => (item.kind === "assistant" ? { ...item, feedbackSaving: false } : item));
    } catch (error) {
      if (epochRef.current !== epoch) {
        abandon();
        return;
      }
      const unavailable = error instanceof ApiError && (error.httpStatus === 401 || error.httpStatus === 404);
      patch(id, (item) =>
        item.kind === "assistant"
          ? { ...item, feedback: previous, feedbackSaving: false, feedbackError: unavailable ? "unavailable" : "retry" }
          : item,
      );
      announce(unavailable ? t.feedbackUnavailable : t.feedbackError);
    } finally {
      feedbackPendingRef.current.delete(id);
    }
  }

  /**
   * Sends a visitor message; false if it was not accepted (empty, too long or a
   * reply in progress). A `retry` does not repeat the visitor's bubble and asks for the next
   * attempt, whatever became of the last one: the server gives the whole answer if there is one.
   */
  function send(raw: string, retry?: Send): boolean {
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
      return retry ? [...kept, reply] : [...kept, { id: newId(), kind: "user", text }, reply];
    });
    const next: Send = retry ? { id: retry.id, text, attempt: retry.attempt + 1 } : { id: newSendId(), text, attempt: 1 };
    void runTurn(next, replyId, epochRef.current);
    return true;
  }

  /**
   * Replaces a session that ended (401 or a confirmed past expiry; null when its token was already retired) with a
   * fresh 24-hour, unremembered one. Invalidates the previous generation (pending turns, streams and persistence
   * replies), drops the rejected token, stops the turn, clears the history and shows loading before a single new
   * session. With `replyId`, the turn that asks for it goes on: only its question and what there is of its reply stay on screen.
   * A failure leaves the chat in the normal failed state with its retry, or is returned for that turn to show it with
   * its question; either way the old token is never used.
   */
  async function renewSession(failedToken: string | null, replyId?: number): Promise<{ ok: true; epoch: number } | { ok: false; failure?: string }> {
    if (tokenRef.current !== failedToken) return { ok: false };
    const epoch = ++epochRef.current;
    pendingFreshRef.current = true;
    if (replyId === undefined) {
      stopTurnRef.current?.();
      stopTurnRef.current = null;
      busyRef.current = false;
      setBusy(false);
      setItems([]);
      setStatus(null);
      setPhase("loading");
      announce(t.loading);
    } else {
      setItems((list) => {
        const question = list.map((item) => item.kind).lastIndexOf("user");
        return list.flatMap((item, index): ChatItem[] => {
          if (index === question || item.id === replyId) return [item];
          // The part an earlier attempt left stays until there is another; it can no longer be rated.
          return index > question && item.kind === "assistant" ? [{ id: item.id, kind: "assistant", text: item.text, incomplete: true }] : [];
        });
      });
    }
    // Retire X before the first await: no other flow may renew it or reuse it while this one opens a session.
    if (failedToken !== null) retire(failedToken);
    try {
      const opened = await newSession(epoch, languageRef.current);
      if (!opened || epochRef.current !== epoch) return { ok: false };
      pendingFreshRef.current = false;
      setPhase("ready");
      return { ok: true, epoch };
    } catch (error) {
      if (epochRef.current !== epoch) return { ok: false };
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        showStatus(inactive);
        return { ok: false };
      }
      if (replyId !== undefined) return { ok: false, failure: startFailureText(startFailure(error), t) };
      failStart(error);
      return { ok: false };
    }
  }

  /** Changes how long `token` lives: its new expiry, null when it has ended (401 or a past expiry), undefined when the request failed. */
  async function setLifetime(token: string, on: boolean): Promise<string | null | undefined> {
    try {
      const { expiresAt } = await api.persistence(token, { remember: on });
      return Date.parse(expiresAt) > Date.now() ? expiresAt : null;
    } catch (error) {
      return isUnauthorized(error) ? null : undefined;
    }
  }

  /**
   * Applies a new public config to the store before any language choice, reconciling the opt-in state. When it turns
   * the option off, the token that was remembered goes back to its 24 hours. If that ends this conversation, only its
   * token goes: the next message opens another.
   */
  function applyConfig(persistence?: { days: number }): void {
    const forgotten = store.configure(persistence);
    setCanRemember(store.canPersist());
    setRemembered(store.isRemembered(tokenRef.current ?? undefined));
    if (forgotten !== undefined) void setLifetime(forgotten, false).then((expiresAt) => expiresAt === null && retire(forgotten));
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
    if (token === null) return announce(t.rememberFailed);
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
      let expiresAt = await setLifetime(token, on);
      let shortened = !on;
      // By token: taking the widget away does not undo what the visitor asked for this conversation.
      if (on && expiresAt && tokenRef.current === token) {
        if (store.remember(true, token, expiresAt)) {
          setRemembered(true);
          return announce(t.remembered);
        }
        // localStorage could not take it: undo the server extension so no long-lived token remains.
        expiresAt = await setLifetime(token, false);
        shortened = true;
      }
      if (tokenRef.current !== token) return;
      const outcome = on ? t.rememberFailed : t.forgotten;
      if (expiresAt === null) {
        // Taken away by the page: the token goes, and no session is opened for nobody.
        if (epochRef.current !== epoch) return retire(token);
        if ((await renewSession(token)).ok) announce(outcome);
        return;
      }
      if (shortened) store.remember(false, token, expiresAt);
      announce(outcome);
    } finally {
      rememberingRef.current = false;
      setRemembering(false);
    }
  }

  return { phase, status, showStatus, items, busy, notice, failure, remembered, remembering, canRemember, start, send, restart, remember, notify, rate, applyConfig, chooseLanguage };
}

export type Chat = ReturnType<typeof useChat>;
