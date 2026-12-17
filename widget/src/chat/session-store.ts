/** `language` is there only when the visitor picked one, so that it lasts as long as the conversation. */
export type StoredSession = { token: string; expiresAt: string | null; language?: string };

/**
 * The conversation token for one appearance, in sessionStorage (ADR 0003/0014).
 * Only written after the visitor opens the chat. If storage is blocked, the token
 * lives in memory for the life of the page.
 */
export function createSessionStore(appearanceId: string) {
  const key = `bubblechat:${appearanceId}:session`;
  let memory: StoredSession | null = null;
  // Kept apart from the entry: a language picked before the chat is opened is saved with the session it opens.
  let chosen: string | undefined;

  function clear(): void {
    memory = null;
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage blocked: memory is the only copy.
    }
  }

  /** A session that can be used: a non-empty token and no expiry, or a valid future expiry date. */
  function usable(session: StoredSession | null): StoredSession | null {
    if (!session) return null;
    if (typeof session.token !== "string" || session.token.trim() === "") return null;
    if (session.expiresAt === null) return session;
    if (typeof session.expiresAt !== "string") return null;
    const expires = Date.parse(session.expiresAt);
    return Number.isFinite(expires) && expires > Date.now() ? session : null;
  }

  /**
   * The stored session if it is valid, without writing or clearing anything. An empty token, an invalid or
   * expired date is invisible here and is only cleaned when the visitor opens the chat (read); blocked storage
   * falls back to memory.
   */
  function peek(): StoredSession | null {
    let session = memory;
    try {
      const raw = sessionStorage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as Partial<StoredSession> | null) : null;
      if (typeof parsed?.token === "string") {
        session = { token: parsed.token, expiresAt: parsed.expiresAt ?? null };
        if (typeof parsed.language === "string") session.language = parsed.language;
      }
    } catch {
      // Blocked storage or a corrupt entry: fall back to memory.
    }
    return usable(session);
  }

  /** The stored session, cleaning an expired entry; called when the chat is opened. */
  function read(): StoredSession | null {
    const session = peek();
    if (session) return session;
    let expired = false;
    try {
      const raw = sessionStorage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as Partial<StoredSession> | null) : null;
      const expires = typeof parsed?.expiresAt === "string" ? Date.parse(parsed.expiresAt) : Number.NaN;
      expired =
        typeof parsed?.token === "string" &&
        parsed.token.trim() !== "" &&
        typeof parsed.expiresAt === "string" &&
        Number.isFinite(expires) &&
        expires <= Date.now();
    } catch {
      // Blocked storage or a corrupt entry: leave it rather than writing before the chat opens.
    }
    if (expired) clear();
    return null;
  }

  function write({ token, expiresAt }: StoredSession): void {
    memory = chosen ? { token, expiresAt, language: chosen } : { token, expiresAt };
    try {
      sessionStorage.setItem(key, JSON.stringify(memory));
    } catch {
      // Storage blocked or full: keep it in memory.
    }
  }

  /**
   * The visitor's language from now on (undefined forgets it). Saved with the conversation, if there is one
   * yet and it holds another: on a reload, taking the language back from the entry writes nothing.
   */
  function choose(language: string | undefined): void {
    chosen = language;
    const session = peek();
    if (session && session.language !== language) write(session);
  }

  return { read, peek, write, clear, choose, chosen: () => chosen };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
