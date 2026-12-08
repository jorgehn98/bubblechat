import { useRef, useState } from "preact/hooks";
import { ApiError, isUnauthorized, type WidgetApi } from "../api/client";
import { MAX_TURN_CHARS, type HistoryMessage, type PublicStatus } from "../api/types";
import type { Messages } from "../i18n/messages";
import type { SessionStore } from "./session-store";

export type ChatItem =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "assistant"; text: string; streaming?: boolean; incomplete?: boolean }
  /** A failed turn; `retry` is the visitor text to send again. */
  | { id: number; kind: "error"; text: string; retry: string };

/**
 * idle: never opened in this page. status: the bot is not active (message, no field).
 * failed: the chat could not start (session or history).
 */
export type ChatPhase = "idle" | "loading" | "ready" | "status" | "failed";

type Options = {
  api: WidgetApi;
  store: SessionStore;
  appearanceId: string;
  language: string;
  t: Messages;
};

let nextId = 0;
const newId = () => ++nextId;

const fromHistory = (message: HistoryMessage): ChatItem =>
  message.role === "user"
    ? { id: newId(), kind: "user", text: message.text }
    : { id: newId(), kind: "assistant", text: message.text };

export function useChat({ api, store, appearanceId, language, t }: Options) {
  const [phase, setPhase] = useState<ChatPhase>("idle");
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  // Refs: async flows must see the latest values, not the render they started in.
  const tokenRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  const showStatus = (next: PublicStatus) => {
    setStatus(next);
    setPhase("status");
  };

  const patch = (id: number, change: (item: ChatItem) => ChatItem | null) =>
    setItems((list) => list.flatMap((item) => (item.id === id ? (change(item) ?? []) : [item])));

  /** Creates a conversation; false when the bot is not active (its status is shown). */
  async function newSession(): Promise<boolean> {
    const session = await api.session({ appearanceId, language });
    if (!session.token) {
      showStatus(session.status);
      return false;
    }
    tokenRef.current = session.token;
    store.write({ token: session.token, expiresAt: session.expiresAt });
    return true;
  }

  /** First open in this page: resume the tab's conversation or create one. */
  async function start(): Promise<void> {
    setPhase("loading");
    try {
      const saved = store.read();
      if (saved) {
        try {
          const history = await api.history(saved.token);
          tokenRef.current = saved.token;
          if (history.status.state !== "active") return showStatus(history.status);
          setItems(history.messages.map(fromHistory));
          setPhase("ready");
          return;
        } catch (error) {
          if (!isUnauthorized(error)) throw error;
          store.clear();
        }
      }
      if (await newSession()) setPhase("ready");
    } catch (error) {
      const inactive = error instanceof ApiError ? error.publicStatus : undefined;
      if (inactive) showStatus(inactive);
      else setPhase("failed");
    }
  }

  async function runTurn(text: string, replyId: number): Promise<void> {
    let received = "";
    try {
      const request = { text, language };
      let body: ReadableStream<Uint8Array>;
      try {
        body = await api.turn(tokenRef.current ?? "", request);
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
        // Expired or foreign token: start a fresh conversation and retry once.
        store.clear();
        if (!(await newSession())) return patch(replyId, () => null);
        body = await api.turn(tokenRef.current ?? "", request);
      }

      const reader = body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
        const sofar = received;
        patch(replyId, (item) => ({ ...item, text: sofar }));
      }
      received += decoder.decode();
      const reply = received;
      patch(replyId, () => ({ id: replyId, kind: "assistant", text: reply }));
    } catch (error) {
      const inactive = error instanceof ApiError && error.httpStatus === 409 ? error.publicStatus : undefined;
      if (inactive) {
        patch(replyId, () => null);
        return showStatus(inactive);
      }
      const partial = received;
      patch(replyId, () => (partial ? { id: replyId, kind: "assistant", text: partial, incomplete: true } : null));
      const message = error instanceof ApiError && error.httpStatus === 429 ? t.rateLimited(error.retryAfter) : t.error;
      setItems((list) => [...list, { id: newId(), kind: "error", text: message, retry: text }]);
    }
  }

  /**
   * Sends a visitor message; false if it was not accepted (empty, too long or a
   * reply in progress). `retryOf` replaces a failed turn instead of repeating the bubble.
   */
  function send(raw: string, retryOf?: number): boolean {
    const text = raw.trim();
    if (!text || text.length > MAX_TURN_CHARS || busyRef.current || phase !== "ready") return false;
    busyRef.current = true;
    setBusy(true);
    const replyId = newId();
    const reply: ChatItem = { id: replyId, kind: "assistant", text: "", streaming: true };
    setItems((list) =>
      retryOf === undefined
        ? [...list, { id: newId(), kind: "user", text }, reply]
        : [...list.filter((item) => item.id !== retryOf), reply],
    );
    void runTurn(text, replyId).finally(() => {
      busyRef.current = false;
      setBusy(false);
    });
    return true;
  }

  return { phase, status, items, busy, start, send };
}

export type Chat = ReturnType<typeof useChat>;
