import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionStore } from "./session-store";

const KEY = "bubblechat:app_1:session";
const stored = (storage: Storage) => JSON.parse(storage.getItem(KEY) ?? "null") as unknown;
const sessionStored = () => stored(sessionStorage);
const localStored = () => stored(localStorage);
const soon = () => new Date(Date.now() - 1_000).toISOString();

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

    store.choose("de");
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "de" });

    store.choose(undefined);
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

  it("accepts a token without expiry as a session", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ token: "tok_1", expiresAt: null }));
    expect(createSessionStore("app_1").peek()).toEqual({ token: "tok_1", expiresAt: null });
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

  it("keeps the picked language for the session that replaces an expired one", () => {
    const store = createSessionStore("app_1");
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    store.choose("pt");

    store.clear();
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
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(localStored()).toBeNull();
    expect(store.isRemembered()).toBe(false);

    expect(store.remember(true)).toBe(true);
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(sessionStored()).toBeNull();
    expect(store.isRemembered()).toBe(true);
    expect(store.read()?.token).toBe("tok_1");

    store.choose("de");
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "de" });
    expect(sessionStored()).toBeNull();

    expect(store.remember(false)).toBe(true);
    expect(localStored()).toBeNull();
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "de" });
    expect(store.isRemembered()).toBe(false);
    expect(store.read()?.token).toBe("tok_1");
  });

  it("retires a stale localStorage entry when the appearance no longer allows persistence", () => {
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", language: "fr" }));
    const store = createSessionStore("app_1");
    // Before config loads, a previous remembered entry can pick the language candidate.
    expect(store.read()?.language).toBe("fr");

    store.configure(undefined);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(store.read()).toBeNull();
    expect(store.isRemembered()).toBe(false);
    store.write({ token: "tok_new", expiresAt: "2099-01-01T00:00:00Z" });
    expect(localStored()).toBeNull();
    expect(sessionStored()).toEqual({ token: "tok_new", expiresAt: "2099-01-01T00:00:00Z" });
  });

  it("ignores localStorage entries when persistence is off", () => {
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_local", expiresAt: "2099-01-01T00:00:00Z" }));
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
      JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", extra: { text: "visitor message" } }),
    ]) {
      localStorage.setItem(KEY, raw);
      expect(store.read()).toBeNull();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(store.isRemembered()).toBe(false);
    }
  });

  it("does not resurrect a persistent entry removed by another tab", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    localStorage.setItem(KEY, JSON.stringify({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" }));
    expect(store.read()?.token).toBe("tok_1");

    localStorage.removeItem(KEY);
    expect(store.read()).toBeNull();
    store.choose("pt");
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("clears both storages on clear() and starts the next session unremembered", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    store.remember(true);
    store.clear();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(store.isRemembered()).toBe(false);
    store.write({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z" });
    expect(sessionStored()).toEqual({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z" });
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
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(store.read()?.token).toBe("tok_1");
    expect(store.remember(true)).toBe(false);
    expect(store.isRemembered()).toBe(false);
    expect(store.read()?.token).toBe("tok_1");
    expect(store.remember(false)).toBe(true);
    expect(store.read()?.token).toBe("tok_1");
  });

  it("stores the expiry the server confirms when moving between storages, and keeps no entry when shortening expires now", () => {
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });

    expect(store.remember(true, "2027-01-16T00:00:00.000Z")).toBe(true);
    expect(localStored()).toEqual({ token: "tok_1", expiresAt: "2027-01-16T00:00:00.000Z" });
    expect(sessionStored()).toBeNull();

    expect(store.remember(false, "2000-01-01T00:00:00.000Z")).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(store.isRemembered()).toBe(false);

    store.write({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z" });
    expect(store.remember(true, "2027-01-16T00:00:00.000Z")).toBe(true);
    expect(store.remember(false, "2099-01-02T00:00:00.000Z")).toBe(true);
    expect(sessionStored()).toEqual({ token: "tok_2", expiresAt: "2099-01-02T00:00:00.000Z" });
  });

  it("keeps the session in sessionStorage when remembering cannot be written", () => {
    const realLocal = localStorage;
    vi.stubGlobal("localStorage", {
      ...realLocal,
      getItem: (key: string) => realLocal.getItem(key),
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: (key: string) => realLocal.removeItem(key),
    });
    const store = createSessionStore("app_1");
    store.configure({ days: 30 });
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(store.remember(true)).toBe(false);
    expect(store.isRemembered()).toBe(false);
    expect(sessionStored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(store.read()?.token).toBe("tok_1");
  });
});
