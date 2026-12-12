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

  function read(): StoredSession | null {
    let session = memory;
    try {
      const raw = sessionStorage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as Partial<StoredSession>) : null;
      if (typeof parsed?.token === "string") {
        session = { token: parsed.token, expiresAt: parsed.expiresAt ?? null };
        if (typeof parsed.language === "string") session.language = parsed.language;
      }
    } catch {
      // Blocked storage or a corrupt entry: fall back to memory.
    }
    if (session?.expiresAt && Date.parse(session.expiresAt) <= Date.now()) {
      clear();
      return null;
    }
    return session;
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
    const session = read();
    if (session && session.language !== language) write(session);
  }

  return { read, write, clear, choose, chosen: () => chosen };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
