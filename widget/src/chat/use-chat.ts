import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { markdownText } from "../../../src/markdown/text";
import { ApiError, isUnauthorized, type WidgetApi } from "../api/client";
import { MAX_TURN_CHARS, type FeedbackValue, type HistoryMessage, type PublicStatus } from "../api/types";
import { type Messages, messagesFor, statusMessage } from "../i18n/messages";
import { replyEpilogue, replyText } from "./epilogue";
import type { SessionStore } from "./session-store";

/**
 * A failed turn to send again: its text and the visitor's bubble (`of`), with what finds it in the history.
 * `after`: the `at` of the last message known to be stored before it was first sent, or "" (an identity, never compared
 * with a clock). `doubt`: how many other sends of the same text since then may be stored too. `ref`: its answer's, once named.
 */
export type Retry = { text: string; of: number; after: string; doubt: number; ref?: string };

export type ChatItem =
  /** `sent`: whether the server holds it; absent while nobody knows, which is never shown as not sent. */
  | { id: number; kind: "user"; text: string; sent?: boolean }
  | {
      id: number;
      kind: "assistant";
      text: string;
      streaming?: boolean;
      incomplete?: boolean;
      /** The server's opaque reference, present only when the answer is stored and can be rated. */
      ref?: string;
      feedback?: FeedbackValue | null;
      feedbackSaving?: boolean;
      feedbackError?: "retry" | "unavailable";
    }
  /** A failure, with its `retry` when there is something to send again. Gone with the next turn. */
  | { id: number; kind: "error"; text: string; retry?: Retry };

/**
 * idle: never opened in this page. status: the bot is not active (message, no field).
 * failed: the chat could not start (session or history).
 */
export type ChatPhase = "idle" | "loading" | "ready" | "status" | "failed";

/** Why a `failed` chat did not start; `wait` holds the seconds before trying again can work, until they pass. */
export type StartFailure = { limited: boolean; wait?: number };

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

/**
 * The server refuses a turn with this `Retry-After` while another of the conversation runs (docs/widget-api.md). That one
 * may be this very message, sent by a request the browser repeated, and not be stored yet.
 */
const RUNNING_TURN_WAIT = 2;

let nextId = 0;
const newId = () => ++nextId;

const fromHistory = (message: HistoryMessage): ChatItem =>
  message.role === "user"
    ? { id: newId(), kind: "user", text: message.text, sent: true }
    : {
        id: newId(),
        kind: "assistant",
        text: message.text,
        ...(message.complete ? {} : { incomplete: true }),
        ...(message.ref === undefined ? {} : { ref: message.ref }),
        feedback: message.feedback ?? null,
      };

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
  const busyRef = useRef(false);
  // Counts the conversations the visitor has left: a turn of an earlier one must not touch this one.
  const epochRef = useRef(0);
  // How far this tab has read the conversation's history: its last message, and the texts sent since.
  const readRef = useRef<{ at: string; posted: string[] }>({ at: "", posted: [] });
  const markRead = (messages: HistoryMessage[]) => {
    readRef.current = { at: messages.at(-1)?.at ?? "", posted: [] };
  };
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
  // Taken away by the page: the turn stops as when the page closes, and what was on its way does nothing more.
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
    const limited = error instanceof ApiError && error.httpStatus === 429;
    const wait = (limited && error.retryAfter) || undefined;
    const reason: StartFailure = { limited, wait };
    setFailure(reason);
    // A retry before the server's wait is over would only be refused again.
    if (wait) setTimeout(() => setFailure({ limited: false }), wait * 1000);
    setPhase("failed");
    announce(startFailureText(reason, words));
  }

  const announceAnswer = ({ text, complete }: HistoryMessage) => announce(complete ? markdownText(text) : t.incomplete);

  /** Paints the conversation as the server holds it; a last question nobody answered gets its notice and its retry. */
  function showHistory(messages: HistoryMessage[], words = t): void {
    markRead(messages);
    const list = messages.map(fromHistory);
    const last = list.at(-1);
    if (last?.kind === "user") {
      list.push({ id: newId(), kind: "error", text: words.noAnswer, retry: { text: last.text, of: last.id, after: messages.at(-2)?.at ?? "", doubt: 0 } });
      announce(words.noAnswer);
    }
    setItems(list);
  }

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
      showStatus(session.status, messagesFor(sessionLanguage));
      return false;
    }
    tokenRef.current = session.token;
    markRead([]);
    startedRef.current = false;
    contactRef.current = false;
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
            const history = await api.history(saved.token, startLanguage ?? languageRef.current);
            tokenRef.current = saved.token;
            pendingFreshRef.current = false;
            if (history.status.state !== "active") {
              showStatus(history.status, words);
              return false;
            }
            showHistory(history.messages, words);
            // Any message means it started: an answer too long for the history comes back without its question.
            startedRef.current = history.messages.length > 0;
            contactRef.current = false;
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
        // After a status, what is still painted belongs to a conversation that is no longer there.
        setItems([]);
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
   * What the server holds of a message: whether it was sent, and its answer if one was stored. Undefined when that
   * cannot be told. The server stores the message before it answers, and the answer even when the connection broke,
   * so a failed turn says nothing about either.
   * With `liveRef` (the server took this turn and named its answer) only that answer is this turn's. Without it, the
   * message is looked for among what the history has after the last message known to be earlier.
   */
  async function readStored({ text, of, after, doubt, ref }: Retry, liveRef?: string): Promise<{ sent: boolean; answer?: HistoryMessage } | undefined> {
    const epoch = epochRef.current;
    let messages: HistoryMessage[];
    try {
      ({ messages } = await api.history(tokenRef.current ?? ""));
    } catch {
      return undefined;
    }
    // Late, for a conversation the visitor left: it says nothing of the one on screen.
    if (epochRef.current !== epoch) return undefined;
    markRead(messages);
    const named = messages.find((message) => message.ref !== undefined && message.ref === (liveRef ?? ref));
    if (liveRef !== undefined || named?.complete) return { sent: true, answer: named };

    const earlier = itemsRef.current.filter((item) => item.id < of && !(item.kind === "user" && item.sent === false));
    const shown = earlier.flatMap((item) => (item.kind === "assistant" && item.ref !== undefined ? [item.ref] : []));
    const isEarlier = (message: HistoryMessage) => message.at === after || (message.ref !== undefined && shown.includes(message.ref));
    const since = messages.slice(messages.map(isEarlier).lastIndexOf(true) + 1);
    const isIt = (message: HistoryMessage) => message.role === "user" && message.text === text;
    const held = since.filter(isIt).length;
    if (held > doubt) {
      const next = since[since.map(isIt).lastIndexOf(true) + 1];
      return { sent: true, answer: next?.role === "assistant" ? next : undefined };
    }
    if (held > 0) return undefined;
    const [first] = messages;
    // The history leaves out what does not fit its size, oldest first: with nothing known in it, the message may be out.
    if (first && since.length === messages.length && (first.role === "assistant" || after !== "" || shown.length > 0)) {
      // An answer too long to carry its question comes alone; it is this one's if no earlier message waits for one
      // and this one's had no other name.
      const last = earlier.at(-1);
      const waiting = last !== undefined && !(last.kind === "assistant" && last.ref !== undefined);
      return messages.length === 1 && first.role === "assistant" && !waiting && ref === undefined ? { sent: true, answer: first } : undefined;
    }
    return { sent: false };
  }

  async function runTurn(message: Retry, replyId: number, epoch: number, retried: boolean): Promise<void> {
    const { text, of } = message;
    let received = "";
    // Once the server is known to hold the message, a later failure does not make it doubtful.
    let sent: boolean | undefined;
    if (itemsRef.current.some((item) => item.id === of && item.kind === "user" && item.sent)) sent = true;
    const markSent = () => patch(of, (item) => (item.kind === "user" ? { ...item, sent } : item));
    /** Shows a stored answer as the history would. A whole one takes the place of what earlier attempts left cut. */
    const showStored = (answer: HistoryMessage) => {
      setItems((list) =>
        list.flatMap((item) => {
          if (item.id === replyId) return [{ ...fromHistory(answer), id: replyId }];
          return answer.complete && item.kind === "assistant" && item.id > of ? [] : [item];
        }),
      );
      announceAnswer(answer);
    };
    const abort = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stop = () => {
      abort.abort();
      reader?.cancel().catch(() => {});
    };
    stopTurnRef.current = stop;
    let activeEpoch = epoch;
    const turn = () => {
      readRef.current.posted.push(text);
      return api.turn(tokenRef.current ?? "", { text, language, epilogue: true }, abort.signal);
    };
    let liveRef: string | undefined;
    const begin = async (): Promise<ReadableStream<Uint8Array>> => {
      const started = await turn();
      if (started.ref) {
        const ref = started.ref;
        liveRef = ref;
        // The server stores the message before it names the answer.
        sent = true;
        patch(replyId, (item) => (item.kind === "assistant" ? { ...item, ref } : item));
      }
      return started.stream;
    };
    try {
      if (retried) {
        // The answer may have been stored since the notice: a whole one is shown, not paid for twice; a cut one is asked again.
        const stored = await readStored(message);
        if (epochRef.current !== activeEpoch) return;
        if (stored?.sent) sent = true;
        if (stored?.answer?.complete) {
          markSent();
          return showStored(stored.answer);
        }
      }
      let body: ReadableStream<Uint8Array>;
      try {
        body = await begin();
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
        // Expired or foreign token: start a fresh conversation and retry once. Not if the visitor already left it.
        if (epochRef.current !== activeEpoch) return;
        const failedToken = tokenRef.current;
        if (failedToken === null) return;
        // Renew through the shared replacement path; a persistence renewal already in progress advanced
        // the epoch and left this turn out at the check above.
        const renewed = await renewSession(failedToken, true);
        if (!renewed.ok) return patch(replyId, () => null);
        activeEpoch = renewed.epoch;
        // The new conversation does not hold what the expired one did.
        sent = undefined;
        message = { text, of, after: "", doubt: 0 };
        body = await begin();
      }
      // The 200 is the server taking the message: the conversation exists for the page from here on.
      if (epochRef.current === activeEpoch && !startedRef.current) {
        startedRef.current = true;
        onConversationStarted?.();
      }

      reader = body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
        const sofar = replyText(received);
        patch(replyId, (item) => ({ ...item, text: sofar }));
      }
      if (epochRef.current !== activeEpoch) return;
      received += decoder.decode();
      const reply = replyText(received);
      // A clean end with no text is a failed generation, not an empty answer.
      if (!reply.trim()) throw new StreamError("empty reply");
      patch(replyId, () => ({ id: replyId, kind: "assistant", text: reply, ...(liveRef === undefined ? {} : { ref: liveRef }) }));
      sent = true;
      markSent();
      // Its reference marks the place in the history: nothing sent before it is in doubt.
      if (liveRef !== undefined) readRef.current.posted = [];
      // Only the whole reply, once: announcing each chunk would talk over itself.
      announce(markdownText(reply));
      // Read only now: a body that broke may hold half an epilogue.
      if (replyEpilogue(received).contact === "created" && !contactRef.current) {
        contactRef.current = true;
        onContactSaved?.();
      }
    } catch (error) {
      if (epochRef.current !== activeEpoch) return;
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        patch(replyId, () => null);
        return showStatus(inactive);
      }
      // Even a refusal: a browser may repeat a request whose connection dropped, and the first one is then the one refused for.
      const stored = await readStored(message, liveRef);
      if (epochRef.current !== activeEpoch) return;
      const refused = error instanceof ApiError && error.httpStatus === 429;
      if (stored?.sent === false && refused && (error.retryAfter ?? 0) <= RUNNING_TURN_WAIT) {
        // It may be stored any moment now: still in doubt, for this message and for the next ones.
        readRef.current.posted.push(text);
      } else sent = sent || stored?.sent;
      markSent();
      // Never offer to pay twice for an answer that is stored. After a retry, a cut one without this turn's name may be the
      // one the visitor asked to replace.
      if (stored?.answer && (stored.answer.complete || !retried || liveRef !== undefined)) return showStored(stored.answer);
      const partial = replyText(received).trim() ? replyText(received) : "";
      patch(replyId, () => (partial ? { id: replyId, kind: "assistant", text: partial, incomplete: true } : null));
      const reason = refused ? t.rateLimited(error.retryAfter) : sent === false ? t.error : t.noAnswer;
      setItems((list) => [...list, { id: newId(), kind: "error", text: reason, retry: { ...message, ref: liveRef ?? message.ref } }]);
      announce(partial ? `${t.incomplete}. ${reason}` : reason);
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
    if (!token || current?.kind !== "assistant" || !current.ref || current.feedbackSaving || current.feedbackError === "unavailable" || feedbackPendingRef.current.has(id)) return;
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
   * reply in progress). A `retry` does not repeat the visitor's bubble.
   */
  function send(raw: string, retry?: Retry): boolean {
    const text = raw.trim();
    if (!text || text.length > MAX_TURN_CHARS || busyRef.current || phase !== "ready") return false;
    busyRef.current = true;
    setBusy(true);
    announce(t.typing);
    // Its bubble first: ids follow the order on screen.
    const { at, posted } = readRef.current;
    const message: Retry = retry ?? { text, of: newId(), after: at, doubt: posted.filter((other) => other === text).length };
    const replyId = newId();
    const reply: ChatItem = { id: replyId, kind: "assistant", text: "", streaming: true };
    // Older failures go away with the new turn: their retry would resend stale text. An unsent message keeps its mark.
    setItems((list) => {
      const kept = list.filter((item) => item.kind !== "error");
      if (!retry) return [...kept, { id: message.of, kind: "user", text }, reply];
      return [...kept.map((item) => (item.id === retry.of && item.kind === "user" ? { ...item, sent: item.sent || undefined } : item)), reply];
    });
    void runTurn(message, replyId, epochRef.current, retry !== undefined);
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
      failStart(error);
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

  return { phase, status, showStatus, items, busy, notice, failure, remembered, remembering, canRemember, start, send, restart, remember, notify, rate, applyConfig, chooseLanguage };
}

export type Chat = ReturnType<typeof useChat>;
