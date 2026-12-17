import { beforeEach, describe, expect, it } from "vitest";
import { createSessionStore } from "./session-store";

const KEY = "bubblechat:app_1:session";
const stored = () => JSON.parse(sessionStorage.getItem(KEY) ?? "null") as unknown;

beforeEach(() => sessionStorage.clear());

describe("session store", () => {
  it("writes nothing when a language is picked before there is a conversation, and saves it with the session", () => {
    const store = createSessionStore("app_1");

    store.choose("fr");
    expect(sessionStorage.length).toBe(0);

    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(stored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "fr" });
    expect(store.read()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "fr" });
  });

  it("adds a language picked mid-conversation to its entry, and drops it when forgotten", () => {
    const store = createSessionStore("app_1");
    store.write({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
    expect(stored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });

    store.choose("de");
    expect(stored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z", language: "de" });

    store.choose(undefined);
    expect(stored()).toEqual({ token: "tok_1", expiresAt: "2099-01-01T00:00:00Z" });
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
  ])("does not count %s as a session and leaves the entry untouched", (_, entry) => {
    sessionStorage.setItem(KEY, JSON.stringify(entry));
    const store = createSessionStore("app_1");

    expect(store.peek()).toBeNull();
    expect(store.read()).toBeNull();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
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
    expect(stored()).toEqual(entry);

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

    expect(stored()).toEqual({ token: "tok_2", expiresAt: "2099-01-01T00:00:00Z", language: "pt" });
  });
});
