/** `language` is there only when the visitor picked one, so that it lasts as long as the conversation. */
export type StoredSession = { token: string; expiresAt: string | null; language?: string };

type StorageKind = "session" | "local";

const storageFor = (kind: StorageKind): Storage | null => {
  try {
    return kind === "session" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
};

/** Structure and types only; expiry is checked by `usable`. Extra fields make the entry unusable. */
const parse = (raw: string): StoredSession | null => {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some((name) => name !== "token" && name !== "expiresAt" && name !== "language")) return null;
    const { token, expiresAt, language } = record;
    if (typeof token !== "string" || token.trim() === "") return null;
    if (expiresAt !== null && (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))) return null;
    if (language !== undefined && (typeof language !== "string" || language.length === 0)) return null;
    return { token, expiresAt: expiresAt === null ? null : expiresAt, ...(typeof language === "string" ? { language } : {}) };
  } catch {
    return null;
  }
};

const isUsable = (session: StoredSession | null): session is StoredSession =>
  session !== null && (session.expiresAt === null || Date.parse(session.expiresAt) > Date.now());

/**
 * The conversation token for one appearance. It lives in sessionStorage by default and, only when the
 * appearance enables conversation persistence and the visitor opts in, in localStorage so other tabs
 * and later visits resume it (APP-D19, docs/widget-api.md). Only `{ token, expiresAt, language? }` is
 * stored, never messages. If storage is blocked or full, the token lives in memory for the life of the page.
 */
export function createSessionStore(appearanceId: string) {
  const key = `bubblechat:${appearanceId}:session`;
  let configured = false;
  let persistenceDays = 0;
  // Kept apart from the entry: a language picked before the chat is opened is saved with the session it opens.
  let chosen: string | undefined;
  // Fallback only when the browser storage cannot be used or a write failed: never a shadow copy of a working store.
  let memory: StoredSession | null = null;
  let memoryActive = false;

  const removeKey = (kind: StorageKind): void => {
    try {
      storageFor(kind)?.removeItem(key);
    } catch {
      // Storage blocked: nothing to remove.
    }
  };

  const writeKey = (kind: StorageKind, session: StoredSession): boolean => {
    try {
      const storage = storageFor(kind);
      if (!storage) return false;
      storage.setItem(key, JSON.stringify(session));
      return true;
    } catch {
      return false;
    }
  };

  const allowLocal = () => (configured ? persistenceDays > 0 : true);

  const memIsValid = (): boolean => {
    if (!memoryActive || memory === null) return false;
    if (isUsable(memory)) return true;
    memory = null;
    memoryActive = false;
    return false;
  };

  /** Reads one storage without writing or clearing; null when absent or unusable. */
  const peekFrom = (kind: StorageKind): StoredSession | null | "unavailable" => {
    let raw: string | null;
    try {
      const storage = storageFor(kind);
      if (!storage) return "unavailable";
      raw = storage.getItem(key);
    } catch {
      return "unavailable";
    }
    if (raw === null) return null;
    const session = parse(raw);
    return isUsable(session) ? session : null;
  };

  /** The stored session if it is valid, without writing or clearing anything (for the proactive bubble). */
  function peek(): StoredSession | null {
    if (allowLocal()) {
      const local = peekFrom("local");
      if (local !== null && local !== "unavailable") {
        memory = null;
        memoryActive = false;
        return local;
      }
    }
    const session = peekFrom("session");
    if (session !== null && session !== "unavailable") {
      memory = null;
      memoryActive = false;
      return session;
    }
    if (memIsValid()) return memory;
    return null;
  }

  /** The stored session, cleaning an expired or invalid entry; called when the chat is opened. */
  function read(): StoredSession | null {
    const active = peek();
    if (active !== null) return active;
    for (const kind of allowLocal() ? (["local", "session"] as const) : (["session"] as const)) {
      try {
        const raw = storageFor(kind)?.getItem(key) ?? null;
        if (raw !== null) removeKey(kind);
      } catch {
        // Storage blocked: leave it rather than writing before the chat opens.
      }
    }
    if (memIsValid()) return memory;
    return null;
  }

  function write({ token, expiresAt }: { token: string; expiresAt: string | null }): void {
    const session: StoredSession = chosen ? { token, expiresAt, language: chosen } : { token, expiresAt };
    const local = configured && persistenceDays > 0 ? peekFrom("local") : null;
    const target: StorageKind = local !== null && local !== "unavailable" ? "local" : "session";
    if (writeKey(target, session)) {
      memory = null;
      memoryActive = false;
      if (target === "local") removeKey("session");
    } else {
      memory = session;
      memoryActive = true;
    }
  }

  function clear(): void {
    memory = null;
    memoryActive = false;
    removeKey("local");
    removeKey("session");
  }

  /**
   * The visitor's language from now on (undefined forgets it). Saved with the conversation, if there is one
   * yet and it holds another: on a reload, taking the language back from the entry writes nothing.
   */
  function choose(language: string | undefined): void {
    chosen = language;
    const session = peek();
    if (session && session.language !== language) write({ token: session.token, expiresAt: session.expiresAt });
  }

  /**
   * Applies the appearance's public policy after the config loads. When persistence is absent, a
   * stale localStorage entry from an earlier configuration is retired (no identifier is created).
   */
  function configure(persistence?: { days: number }): void {
    configured = true;
    persistenceDays = persistence && Number.isInteger(persistence.days) && persistence.days > 0 ? persistence.days : 0;
    if (persistenceDays === 0) removeKey("local");
  }

  const isRemembered = (): boolean => {
    if (!configured || persistenceDays === 0) return false;
    const local = peekFrom("local");
    return local !== null && local !== "unavailable";
  };

  /**
   * Moves the current session between sessionStorage (not remembered) and localStorage (remembered),
   * with the expiry the server confirmed. When the new expiry is already past on unticking, no entry is
   * kept: that session has expired. Returns false when remembering could not be written; it then
   * stays in the previous store.
   */
  function remember(on: boolean, expiresAt?: string): boolean {
    if (!configured || persistenceDays === 0) return false;
    const session = peek();
    if (!on) removeKey("local");
    if (session === null) return !on;
    const next: StoredSession =
      expiresAt !== undefined && (expiresAt === null || Number.isFinite(Date.parse(expiresAt))) ? { ...session, expiresAt } : session;
    if (!on) {
      if (next.expiresAt !== null && Date.parse(next.expiresAt) <= Date.now()) {
        removeKey("session");
        memory = null;
        memoryActive = false;
        return true;
      }
      if (!writeKey("session", next)) {
        memory = next;
        memoryActive = true;
      } else {
        memory = null;
        memoryActive = false;
      }
      return true;
    }
    if (!writeKey("local", next)) return false;
    removeKey("session");
    memory = null;
    memoryActive = false;
    return true;
  }

  return { read, peek, write, clear, choose, chosen: () => chosen, configure, isRemembered, remember };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
