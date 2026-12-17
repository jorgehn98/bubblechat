/** `language` is there only when the visitor picked one, so that it lasts as long as the conversation. */
export type StoredSession = { token: string; expiresAt: string; language?: string };

type StorageKind = "session" | "local";

const storageFor = (kind: StorageKind): Storage | null => {
  try {
    return kind === "session" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
};

const parse = (raw: string): StoredSession | null => {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some((name) => name !== "token" && name !== "expiresAt" && name !== "language")) return null;
    const { token, expiresAt, language } = record;
    if (typeof token !== "string" || token.length === 0) return null;
    if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) return null;
    if (language !== undefined && (typeof language !== "string" || language.length === 0)) return null;
    return { token, expiresAt, ...(typeof language === "string" ? { language } : {}) };
  } catch {
    return null;
  }
};

/**
 * The conversation token for one appearance. It lives in sessionStorage by default and, only when the
 * appearance enables conversation persistence and the visitor opts in, in localStorage so other tabs
 * and later visits resume it (APP-D18, docs/widget-api.md). Only `{ token, expiresAt, language? }` is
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

  /** A valid entry from that storage, or "unavailable" when the storage itself cannot be read. */
  const readFrom = (kind: StorageKind): StoredSession | null | "unavailable" => {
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
    if (session === null || Date.parse(session.expiresAt) <= Date.now()) {
      removeKey(kind);
      return null;
    }
    return session;
  };

  const allowLocal = () => (configured ? persistenceDays > 0 : true);

  const memIsValid = (): boolean => {
    if (!memoryActive || memory === null) return false;
    if (Date.parse(memory.expiresAt) <= Date.now()) {
      memory = null;
      memoryActive = false;
      return false;
    }
    return true;
  };

  function read(): StoredSession | null {
    if (allowLocal()) {
      const local = readFrom("local");
      if (local !== null && local !== "unavailable") {
        memory = null;
        memoryActive = false;
        return local;
      }
    }
    const session = readFrom("session");
    if (session !== null && session !== "unavailable") {
      memory = null;
      memoryActive = false;
      return session;
    }
    // Only when a write failed or storage is blocked: never a shadow copy of a working store.
    if (memIsValid()) return memory;
    return null;
  }

  function write({ token, expiresAt }: { token: string; expiresAt: string | null }): void {
    // A session with a token always has expiresAt; without it the entry cannot be validated later.
    if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) return;
    const session: StoredSession = chosen ? { token, expiresAt, language: chosen } : { token, expiresAt };
    // Existing local entry means the visitor opted in: updates of the same session stay there.
    const local = configured && persistenceDays > 0 ? readFrom("local") : null;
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
    const session = read();
    if (session && session.language !== language) write(session);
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

  const isRemembered = (): boolean => configured && persistenceDays > 0 && readFrom("local") !== null && readFrom("local") !== "unavailable";

  /**
   * Moves the current session between sessionStorage (not remembered) and localStorage (remembered),
   * with the expiry the server confirmed. When the new expiry is already past on unticking, no entry is
   * kept: that session has expired. Returns false when remembering could not be written; it then
   * stays in the previous store.
   */
  function remember(on: boolean, expiresAt?: string): boolean {
    if (!configured || persistenceDays === 0) return false;
    const session = read();
    if (!on) removeKey("local");
    if (session === null) return !on;
    const next = expiresAt !== undefined && Number.isFinite(Date.parse(expiresAt)) ? { ...session, expiresAt } : session;
    if (!on) {
      if (Date.parse(next.expiresAt) <= Date.now()) {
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

  return { read, write, clear, choose, chosen: () => chosen, configure, isRemembered, remember };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
