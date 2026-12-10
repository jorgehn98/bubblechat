export type StoredSession = { token: string; expiresAt: string | null };

/**
 * The conversation token for one appearance, in sessionStorage (ADR 0003/0014).
 * Only touched after the visitor opens the chat. If storage is blocked, the token
 * lives in memory for the life of the page.
 */
export function createSessionStore(appearanceId: string) {
  const key = `bubblechat:${appearanceId}:session`;
  let memory: StoredSession | null = null;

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
      if (typeof parsed?.token === "string") session = { token: parsed.token, expiresAt: parsed.expiresAt ?? null };
    } catch {
      // Blocked storage or a corrupt entry: fall back to memory.
    }
    if (session?.expiresAt && Date.parse(session.expiresAt) <= Date.now()) {
      clear();
      return null;
    }
    return session;
  }

  function write(session: StoredSession): void {
    memory = session;
    try {
      sessionStorage.setItem(key, JSON.stringify(session));
    } catch {
      // Storage blocked or full: keep it in memory.
    }
  }

  return { read, write, clear };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
