/** `language` is there only when the visitor picked one, so that it lasts as long as the conversation. */
export type StoredSession = { token: string; expiresAt: string | null; language?: string };

type StorageKind = "session" | "local";

/** ISO 8601 timestamp as the server returns it, with optional fraction and Z or offset. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const storageFor = (kind: StorageKind): Storage | null => {
  try {
    return kind === "session" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
};

/**
 * Structure and types only; expiry is checked by `usable`. Extra fields make the entry unusable.
 * localStorage requires a future ISO expiry (never null); sessionStorage still accepts the older
 * token without expiry (null) that the widget could leave.
 */
const parse = (raw: string, forLocal: boolean): StoredSession | null => {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some((name) => name !== "token" && name !== "expiresAt" && name !== "language")) return null;
    const { token, expiresAt, language } = record;
    if (typeof token !== "string" || token.trim() === "") return null;
    if (expiresAt === null) {
      if (forLocal) return null;
    } else if (typeof expiresAt !== "string" || !ISO.test(expiresAt) || !Number.isFinite(Date.parse(expiresAt))) {
      return null;
    }
    if (language !== undefined && (typeof language !== "string" || language.length === 0)) return null;
    return { token, expiresAt: expiresAt === null ? null : expiresAt, ...(typeof language === "string" ? { language } : {}) };
  } catch {
    return null;
  }
};

const usable = (session: StoredSession | null, forLocal: boolean): session is StoredSession => {
  if (session === null) return false;
  if (session.expiresAt === null) return !forLocal;
  return Date.parse(session.expiresAt) > Date.now();
};

const isoFuture = (value: string): boolean => ISO.test(value) && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now();

const withoutLanguage = (session: StoredSession, language: string | undefined): StoredSession => ({
  token: session.token,
  expiresAt: session.expiresAt,
  ...(language ? { language } : {}),
});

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

  const rawFrom = (kind: StorageKind): string | null | "unavailable" => {
    try {
      const storage = storageFor(kind);
      if (!storage) return "unavailable";
      return storage.getItem(key);
    } catch {
      return "unavailable";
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
    if (usable(memory, true)) return true;
    memory = null;
    memoryActive = false;
    return false;
  };

  /** Reads one storage without writing or clearing; null when absent or not usable. */
  const peekFrom = (kind: StorageKind): StoredSession | null => {
    const raw = rawFrom(kind);
    if (raw === null || raw === "unavailable") return null;
    const session = parse(raw, kind === "local");
    return usable(session, kind === "local") ? session : null;
  };

  /** The stored session without writing or clearing anything; the tab's own sessionStorage wins over localStorage. */
  function peek(): StoredSession | null {
    const session = peekFrom("session");
    if (session !== null) {
      memory = null;
      memoryActive = false;
      return session;
    }
    if (allowLocal()) {
      const local = peekFrom("local");
      if (local !== null) {
        memory = null;
        memoryActive = false;
        return local;
      }
    }
    if (memIsValid()) return memory;
    return null;
  }

  /** Reads and cleans one storage: an invalid or expired entry is removed and counts as absent. */
  const readClean = (kind: StorageKind): StoredSession | null => {
    const raw = rawFrom(kind);
    if (raw === null || raw === "unavailable") return null;
    const session = parse(raw, kind === "local");
    if (!usable(session, kind === "local")) {
      removeKey(kind);
      return null;
    }
    return session;
  };

  /** The stored session, cleaning every invalid or expired entry; called when the chat is opened. */
  function read(): StoredSession | null {
    const session = readClean("session");
    const local = allowLocal() ? readClean("local") : null;
    if (session !== null) {
      memory = null;
      memoryActive = false;
      return session;
    }
    if (local !== null) {
      memory = null;
      memoryActive = false;
      return local;
    }
    if (memIsValid()) return memory;
    return null;
  }

  /** New sessions always go to this tab's sessionStorage, even if another tab left a remembered one in localStorage. */
  function write({ token, expiresAt }: { token: string; expiresAt: string | null }): void {
    const session: StoredSession = chosen ? { token, expiresAt, language: chosen } : { token, expiresAt };
    if (writeKey("session", session)) {
      memory = null;
      memoryActive = false;
    } else {
      memory = session;
      memoryActive = true;
    }
  }

  /**
   * Clears the entries of one conversation token, leaving another tab's remembered conversation alone.
   * Without a token it clears both stores (only for explicit full cleanup in tests).
   */
  function clear(token?: string): void {
    if (token === undefined) {
      memory = null;
      memoryActive = false;
      removeKey("local");
      removeKey("session");
      return;
    }
    const rawLocal = rawFrom("local");
    if (rawLocal !== null && rawLocal !== "unavailable") {
      const local = parse(rawLocal, true);
      if (local?.token === token) removeKey("local");
    }
    const rawSession = rawFrom("session");
    if (rawSession !== null && rawSession !== "unavailable") {
      const session = parse(rawSession, false);
      if (session?.token === token) removeKey("session");
    }
    if (memoryActive && memory?.token === token) {
      memory = null;
      memoryActive = false;
    }
  }

  /**
   * The visitor's language from now on (undefined forgets it). Without a token it only lives in
   * memory for the next session: writes always require the token of the conversation they update,
   * so a config or boot choice cannot change another tab's remembered conversation.
   */
  function choose(language: string | undefined, token?: string): void {
    chosen = language;
    if (token === undefined) return;
    for (const kind of ["session", "local"] as const) {
      if (kind === "local" && !allowLocal()) continue;
      const raw = rawFrom(kind);
      if (raw === null || raw === "unavailable") continue;
      const session = parse(raw, kind === "local");
      if (!usable(session, kind === "local") || session.token !== token) continue;
      if (session.language !== language) writeKey(kind, withoutLanguage(session, language));
      return;
    }
    if (memoryActive && memory !== null && memory.token === token) memory = withoutLanguage(memory, language);
  }

  /**
   * Applies the appearance's public policy after the config loads. When persistence is absent, a
   * stale localStorage entry is retired; when it is present, an invalid or expired local entry is
   * removed at mount (removing does not create an identifier, and keeps the legal text true). A valid
   * remembered entry stays untouched until the visitor opens the chat.
   */
  function configure(persistence?: { days: number }): void {
    configured = true;
    persistenceDays = persistence && Number.isInteger(persistence.days) && persistence.days > 0 ? persistence.days : 0;
    if (persistenceDays === 0) {
      removeKey("local");
      return;
    }
    const raw = rawFrom("local");
    if (raw !== null && raw !== "unavailable") {
      const session = parse(raw, true);
      if (!usable(session, true)) removeKey("local");
    }
  }

  /** True when this tab can write localStorage; read-only check, creates nothing. */
  const canPersist = (): boolean => {
    if (!configured || persistenceDays === 0) return false;
    const storage = storageFor("local");
    if (!storage) return false;
    try {
      storage.getItem(key);
      return true;
    } catch {
      return false;
    }
  };

  const isRemembered = (token?: string): boolean => {
    if (!configured || persistenceDays === 0 || token === undefined) return false;
    const local = peekFrom("local");
    return local !== null && local.token === token;
  };

  /** Removes this token's entry from localStorage immediately (used on unticking before any await). */
  function unremember(token: string): boolean {
    const raw = rawFrom("local");
    if (raw === null || raw === "unavailable") return false;
    const local = parse(raw, true);
    if (!usable(local, true) || local.token !== token) return false;
    removeKey("local");
    // Keep the current conversation alive in this tab only (it disappears with the tab).
    if (!usable(local, false)) return true;
    if (writeKey("session", local)) {
      memory = null;
      memoryActive = false;
    } else {
      memory = local;
      memoryActive = true;
    }
    return true;
  }

  /**
   * Moves the session of `token` between sessionStorage (not remembered) and localStorage (remembered),
   * with the expiry the server confirmed. Only the entry of that token is touched. When unticking
   * yields a past expiry, no entry is kept for it. Returns false when remembering could not be written;
   * it then stays in the previous store.
   */
  function remember(on: boolean, token: string, expiresAt?: string): boolean {
    if (!configured || persistenceDays === 0) return false;
    const sessionEntry = peekFrom("session");
    const localEntry = allowLocal() ? peekFrom("local") : null;
    const matchingSession = sessionEntry?.token === token ? sessionEntry : null;
    const matchingLocal = localEntry?.token === token ? localEntry : null;
    const matchingMemory = memoryActive && memory !== null && memory.token === token ? memory : null;
    const current = matchingSession ?? matchingLocal ?? matchingMemory;

    if (!on) {
      // Unticking only removes the local entry if it is this conversation's; another tab's stays.
      if (matchingLocal !== null) removeKey("local");
      const base = matchingSession ?? matchingLocal ?? matchingMemory;
      if (base === null) return true;
      if (expiresAt !== undefined) {
        if (!isoFuture(expiresAt)) {
          if (matchingSession !== null) removeKey("session");
          if (matchingMemory !== null) {
            memory = null;
            memoryActive = false;
          }
          return true;
        }
        const next = { ...base, expiresAt };
        if (writeKey("session", next)) {
          memory = null;
          memoryActive = false;
        } else {
          memory = next;
          memoryActive = true;
        }
        return true;
      }
      if (matchingSession === null && base.expiresAt !== null && Date.parse(base.expiresAt) <= Date.now()) {
        memory = null;
        memoryActive = false;
        return true;
      }
      if (matchingSession === null) {
        if (writeKey("session", base)) {
          memory = null;
          memoryActive = false;
        } else {
          memory = base;
          memoryActive = true;
        }
      }
      return true;
    }

    if (current === null) return false;
    const nextExpiry = expiresAt !== undefined ? expiresAt : current.expiresAt;
    if (nextExpiry === null || !isoFuture(nextExpiry)) return false;
    const next: StoredSession = { ...current, expiresAt: nextExpiry };
    if (!writeKey("local", next)) return false;
    if (matchingSession !== null) removeKey("session");
    if (matchingMemory !== null) {
      memory = null;
      memoryActive = false;
    }
    return true;
  }

  return { read, peek, write, clear, choose, chosen: () => chosen, configure, canPersist, isRemembered, unremember, remember };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
