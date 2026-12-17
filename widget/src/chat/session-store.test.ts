import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionStore } from "./session-store";

const KEY = "bubblechat:app_1:session";
const stored = (storage: Storage) => JSON.parse(storage.getItem(KEY) ?? "null") as unknown;
const sessionStored = () => stored(sessionStorage);
const localStored = () => stored(localStorage);
const soon = () => new Date(Date.now() - 1_000).toISOString();
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const memoryStorage = (): Storage => {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
    clear: () => data.clear(),
    key: (index) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("session store", () => {
  it("writes nothing when a language is picked before there is a conversation, and saves it with the session", () => {
    const store = createSessionStore("app_1");

    store.choose("fr");
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);

    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "fr" });
    expect(store.read()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "fr" });
  });

  it("adds a language picked mid-conversation to its entry, and drops it when forgotten", () => {
    const store = createSessionStore("app_1");
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });

    store.choose("de", "tok_1");
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "de" });

    store.choose(undefined, "tok_1");
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
  });

  it("reads the language a reloaded page left in the entry", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "it" }));

    expect(createSessionStore("app_1").read()?.language).toBe("it");
  });

  it("peeks without writing or clearing and hides an expired entry until read cleans it on open", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_old", expiresAt: "2000-01-01T00:00:00Z", language: "fr" }));
    const store = createSessionStore("app_1");

    expect(store.peek()).toBeNull();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    expect(store.read()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    ["an empty token", { token: "", expiresAt: null }],
    ["an invalid expiry date", { token: "tok_1", expiresAt: "not-a-date" }],
  ])("does not count %s as a session; peek leaves it untouched and read clears it on open", (_, entry) => {
    sessionStorage.setItem(KEY, JSON.stringify(entry));
    const store = createSessionStore("app_1");

    expect(store.peek()).toBeNull();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    expect(store.read()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("accepts a token without expiry as a sessionStorage session, but never as a localStorage one", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_1", expiresAt: null }));
    const store = createSessionStore("app_1");
    expect(store.peek()).toEqual({ token: "tok_1", expiresAt: null });

    sessionStorage.clear();
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_1", expiresAt: null }));
    store.configure({ days: 30 });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(store.peek()).toBeNull();
  });

  it("rejects non-ISO dates in localStorage and cleans invalid or expired entries when the config loads", () => {
    const valid = { token: "tok_1", expiresAt: future(10), language: "fr" };
    for (const bad of [
      JSON.stringify({ token: "tok_old", expiresAt: soon() }),
      JSON.stringify({ token: "tok_old", expiresAt: "not-a-date" }),
      JSON.stringify({ token: "tok_old", expiresAt: "Mon, 01 Jan 2099 00:00:00 GMT" }),
      JSON.stringify({ token: "tok_old", expiresAt: null }),
      JSON.stringify({ token: "tok_old", expiresAt: future(10), extra: { text: "visitor message" } }),
      "{broken",
    ]) {
      localStorage.setItem(KEY, bad);
      const store = createSessionStore("app_1");
      store.configure({ days: 30 });
      expect(localStorage.getItem(KEY)).toBeNull();
    }
    localStorage.setItem(KEY, JSON.stringify(valid));
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    expect(localStored()).toEqual(valid);
  });

  it("peeks a valid entry without writing and ignores a corrupt one", () => {
    const entry = { token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "fr" };
    sessionStorage.setItem(KEY, JSON.stringify(entry));
    const store = createSessionStore("app_1");

    expect(store.peek()).toEqual(entry);
    expect(sessionStored()).toEqual(entry);

    sessionStorage.setItem(KEY, "{not json");
    expect(store.peek()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("{not json");
  });

  it("gives the tab's sessionStorage priority over localStorage and cleans mixed entries on read", () => {
    const local = { token: "tok_local", expiresAt: future(20), language: "fr" };
    const session = { token: "tok_session", expiresAt: future(1), language: "it" };
    localStorage.setItem(KEY, JSON.stringify(local));
    sessionStorage.setItem(KEY, JSON.stringify(session));
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    expect(store.peek()).toEqual(session);
    expect(store.read()).toEqual(session);
    expect(localStored()).toEqual(local);

    // Expired/invalid local entry plus a valid session entry: local is cleaned and session wins.
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_old", expiresAt: soon() }));
    expect(store.read()).toEqual(session);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStored()).toEqual(session);

    // Valid local entry plus an expired session entry: session is cleaned on open and local is returned.
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_old", expiresAt: soon() }));
    localStorage.setItem(KEY, JSON.stringify(local));
    expect(store.read()).toEqual(local);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the picked language for the session that replaces an expired one", () => {
    const store = createSessionStore("app_1");
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    store.choose("pt");

    store.clear("tok_1");
    store.write({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z" });

    expect(sessionStored()).toEqual({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z", language: "pt" });
  });

  it("never stores messages or other fields from a corrupt or invalid entry, and clears it", () => {
    for (const raw of [
      "not json",
      "[]",
      JSON.stringify({ token: "", expiresAt: "2099-01-01T00:00:00Z" }),
      JSON.stringify({ token: "tok_1", expiresAt: "not-a-date" }),
      JSON.stringify({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "" }),
      JSON.stringify({ token: "tok_1", expiresAt: "2000-01-01T00:00:00Z" }),
    ]) {
      sessionStorage.setItem(KEY, raw);
      expect(createSessionStore("app_1").read()).toBeNull();
      expect(sessionStorage.getItem(KEY)).toBeNull();
    }
  });

  it("drops the in-memory entry when another tab removes the stored one", () => {
    const store = createSessionStore("app_1");
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(store.read()?.token).toBe("tok_1");

    sessionStorage.removeItem(KEY);
    expect(store.read()).toBeNull();
    store.choose("fr");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe("conversation persistence opt-in", () => {
  it("only remembers after configure enables it and the visitor opts in, then moves between storages", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const expiry = future(1);
    store.write({ token: "tok_1", expiresAt: expiry });
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: expiry });
    expect(localStored()).toBeNull();
    expect(store.isRemembered("tok_1")).toBe(false);

    expect(store.remember(true, "tok_1")).toBe(true);
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: expiry });
    expect(sessionStored()).toBeNull();
    expect(store.isRemembered("tok_1")).toBe(true);
    expect(store.read()?.token).toBe("tok_1");

    store.choose("de", "tok_1");
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: expiry, language: "de" });
    expect(sessionStored()).toBeNull();

    expect(store.unremember("tok_1")).toBe(true);
    expect(localStored()).toBeNull();
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: expiry, language: "de" });
    expect(store.remember(false, "tok_1")).toBe(true);
    expect(localStored()).toBeNull();
    expect(store.isRemembered("tok_1")).toBe(false);
    expect(store.read()?.token).toBe("tok_1");
  });

  it("retires a stale localStorage entry when the appearance no longer allows persistence", () => {
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_old", expiresAt: future(20), language: "fr" }));
    const store = createSessionStore("app_1");
    // Before config loads, a previous remembered entry can pick the language candidate.
    expect(store.read()?.language).toBe("fr");

    store.configure(undefined);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(store.read()).toBeNull();
    expect(store.isRemembered("tok_old")).toBe(false);
    const expiry = future(1);
    store.write({ token: "tok_new", expiresAt: expiry });
    expect(localStored()).toBeNull();
    expect(sessionStored()).toEqual({ token: "tok_new", expiresAt: expiry });
  });

  it("ignores localStorage entries when persistence is off", () => {
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_local", expiresAt: future(20) }));
    const store = createSessionStore("app_1");
    store.configure(undefined);
    expect(store.read()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("clears an expired or corrupt persistent entry and reports it as not remembered", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    for (const raw of [
      JSON.stringify({ token: "tok_old", expiresAt: soon() }),
      "{broken",
      JSON.stringify({ token: "tok_old", expiresAt: future(20), extra: { text: "visitor message" } }),
    ]) {
      localStorage.setItem(KEY, raw);
      expect(store.read()).toBeNull();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(store.isRemembered("tok_old")).toBe(false);
    }
  });

  it("does not resurrect a persistent entry removed by another tab", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const entry = { token: "tok_1", expiresAt: future(20) };
    localStorage.setItem(KEY, JSON.stringify(entry));
    expect(store.read()?.token).toBe("tok_1");

    localStorage.removeItem(KEY);
    expect(store.read()).toBeNull();
    store.choose("pt", "tok_1");
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("clears the conversation's stored entry on clear(token) and starts the next session unremembered", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    store.write({ token: "tok_1", expiresAt: future(1) });
    store.remember(true, "tok_1");
    store.clear("tok_1");
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(store.isRemembered("tok_1")).toBe(false);
    store.write({ token: "tok_2", expiresAt: future(1) });
    expect(sessionStored()).toMatchObject({ token: "tok_2" });
    expect(localStored()).toBeNull();
  });

  it("keeps the session in memory when storage is blocked, and refusing to remember leaves it untouched", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    vi.stubGlobal("sessionStorage", throwing);
    vi.stubGlobal("localStorage", throwing);
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    store.write({ token: "tok_1", expiresAt: future(1) });
    expect(store.read()?.token).toBe("tok_1");
    expect(store.canPersist()).toBe(false);
    expect(store.remember(true, "tok_1")).toBe(false);
    expect(store.isRemembered("tok_1")).toBe(false);
    expect(store.read()?.token).toBe("tok_1");
    expect(store.remember(false, "tok_1")).toBe(true);
    expect(store.read()?.token).toBe("tok_1");
  });

  it("stores the expiry the server confirms when moving between storages, and keeps no entry when shortening expires now", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const longExpiry = future(30);
    const shortExpiry = future(1);
    store.write({ token: "tok_1", expiresAt: shortExpiry });

    expect(store.remember(true, "tok_1", longExpiry)).toBe(true);
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: longExpiry });
    expect(sessionStored()).toBeNull();

    expect(store.remember(false, "tok_1", "2000-01-01T00:00:00.000Z")).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(store.isRemembered("tok_1")).toBe(false);

    store.write({ token: "tok_2", expiresAt: shortExpiry });
    expect(store.remember(true, "tok_2", longExpiry)).toBe(true);
    expect(store.remember(false, "tok_2", shortExpiry)).toBe(true);
    expect(sessionStored()).toEqual({ token: "tok_2", expiresAt: shortExpiry });
  });

  it("keeps the session in sessionStorage when remembering cannot be written", () => {
    const realLocal = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => realLocal.getItem(key),
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: (key: string) => realLocal.removeItem(key),
      clear: () => realLocal.clear(),
      key: (index: number) => realLocal.key(index),
      get length() {
        return realLocal.length;
      },
    });
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const expiry = future(1);
    store.write({ token: "tok_1", expiresAt: expiry });
    expect(store.remember(true, "tok_1", future(30))).toBe(false);
    expect(store.isRemembered("tok_1")).toBe(false);
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: expiry });
    expect(store.read()?.token).toBe("tok_1");
  });

  it("never moves or rewrites another conversation's entry: remember, choose and unremember act on the given token", () => {
    const tabA = memoryStorage();
    const tabB = memoryStorage();
    const storeA = createSessionStore("app_1");
    const storeB = createSessionStore("app_1");
    const expiryX = future(30);
    const expiryY = future(29);

    vi.stubGlobal("sessionStorage", tabA);
    storeA.configure({ days: 30 });
    const expiryA = future(1);
    storeA.write({ token: "X", expiresAt: expiryA });
    vi.stubGlobal("sessionStorage", tabB);
    storeB.configure({ days: 30 });
    const expiryB = future(1);
    storeB.write({ token: "Y", expiresAt: expiryB });

    vi.stubGlobal("sessionStorage", tabA);
    expect(storeA.remember(true, "X", expiryX)).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ token: "X", expiresAt: expiryX });

    vi.stubGlobal("sessionStorage", tabB);
    expect(storeB.remember(true, "Y", expiryY)).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ token: "Y", expiresAt: expiryY });
    expect(tabB.getItem(KEY)).toBeNull();
    expect(storeB.peek()).toEqual({ token: "Y", expiresAt: expiryY });

    // Language changes from tab B must not rewrite token X or touch a different remembered token.
    localStorage.setItem(KEY, JSON.stringify({ token: "X", expiresAt: expiryX, language: "de" }));
    tabB.setItem(KEY, JSON.stringify({ token: "Y", expiresAt: expiryY, language: "en" }));
    storeB.choose("fr", "Y");
    expect(JSON.parse(tabB.getItem(KEY) ?? "null")).toEqual({ token: "Y", expiresAt: expiryY, language: "fr" });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ token: "X", expiresAt: expiryX, language: "de" });
    storeB.choose("it", "X");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ token: "X", expiresAt: expiryX, language: "it" });
    expect(JSON.parse(tabB.getItem(KEY) ?? "null")).toEqual({ token: "Y", expiresAt: expiryY, language: "fr" });

    // Unticking token Y does not remove token X's local entry when token Y is only in this tab's session.
    localStorage.setItem(KEY, JSON.stringify({ token: "X", expiresAt: expiryX }));
    expect(storeB.unremember("Y")).toBe(false);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({ token: "X", expiresAt: expiryX });
  });

  it("writes new sessions to sessionStorage without overwriting another tab's remembered entry", () => {
    const tabA = memoryStorage();
    const tabB = memoryStorage();
    const remembered = { token: "B", expiresAt: future(25), language: "fr" };
    localStorage.setItem(KEY, JSON.stringify(remembered));
    vi.stubGlobal("sessionStorage", tabB);
    const storeB = createSessionStore("app_1");
    storeB.configure({ days: 30 });

    const expiryA = future(1);
    storeB.write({ token: "A", expiresAt: expiryA });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual(remembered);
    expect(JSON.parse(tabB.getItem(KEY) ?? "null")).toEqual({ token: "A", expiresAt: expiryA });

    // A new tab with no session of its own resumes the remembered conversation.
    vi.stubGlobal("sessionStorage", tabA);
    const storeA = createSessionStore("app_1");
    storeA.configure({ days: 30 });
    expect(storeA.peek()?.token).toBe("B");
    expect(storeA.isRemembered("B")).toBe(true);
    expect(storeA.isRemembered("A")).toBe(false);
  });

  it("choose without a token only keeps the language in memory and never rewrites an existing entry", () => {
    const entry = { token: "tok_other", expiresAt: future(20), language: "de" };
    localStorage.setItem(KEY, JSON.stringify(entry));
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });

    store.choose("fr");
    expect(localStored()).toEqual(entry);
    expect(sessionStored()).toBeNull();

    store.write({ token: "tok_new", expiresAt: future(1) });
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? "null")).toMatchObject({ token: "tok_new", language: "fr" });
  });

  it("clear(token) removes only that token's entries and leaves another conversation's remembered entry", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const other = { token: "tok_other", expiresAt: future(20), language: "fr" };
    localStorage.setItem(KEY, JSON.stringify(other));
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_current", expiresAt: future(1), language: "es" }));

    store.clear("tok_current");
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(localStored()).toEqual(other);

    store.write({ token: "tok_next", expiresAt: future(1) });
    store.remember(true, "tok_next", future(30));
    store.clear("tok_next");
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("unremember removes the local entry immediately and moves it to this tab's sessionStorage", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    const expiry = future(20);
    store.write({ token: "tok_1", expiresAt: future(1) });
    store.remember(true, "tok_1", expiry);
    expect(localStorage.getItem(KEY)).not.toBeNull();

    expect(store.unremember("tok_1")).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: expiry });
    expect(store.isRemembered("tok_1")).toBe(false);
  });
});
