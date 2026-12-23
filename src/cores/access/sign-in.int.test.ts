import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, onTestFinished, vi } from "vitest";

import { sql } from "drizzle-orm";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { listEvents } from "@/platform/events";

import { bootstrapAdmin, getScope, signIn, signOut } from ".";
import { getAuth } from "./internal/auth";

// The cookies of the Server Action response: signIn and signOut write them through next/headers.
const jar = vi.hoisted(() => new Map<string, { value: string; options: Record<string, unknown> }>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string, options: Record<string, unknown>) => jar.set(name, { value, options }),
  }),
}));

const ADMIN_EMAIL = "admin@example.test";
const ADMIN_PASSWORD = "admin-password-for-tests";
const SESSION = "bubblechat.session_token";
// In BUBBLECHAT_TRUSTED_PROXIES (tests/integration/setup-env.ts).
const PROXY = "192.0.2.10";

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  await bootstrapAdmin(ADMIN_EMAIL, ADMIN_PASSWORD);
});
afterAll(() => closeDb());
beforeEach(() => jar.clear());

let lastIp = 0;
/** The headers of a Server Action request from a client of its own, as the client IP preload leaves them. */
const fromNewAddress = () => new Headers({ "x-forwarded-for": `10.30.0.${++lastIp}, ${PROXY}`, "user-agent": "test" });

/** Request headers carrying the session cookie that signIn set. */
function sessionHeaders(): Headers {
  const cookie = jar.get(SESSION);
  expect(cookie).toBeDefined();
  return new Headers({ cookie: `${SESSION}=${encodeURIComponent((cookie as { value: string }).value)}` });
}

describe("signIn", () => {
  it("sets an http-only session cookie that getScope accepts", async () => {
    expect(await signIn(fromNewAddress(), { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).toEqual({ status: "ok" });
    expect(jar.get(SESSION)?.options).toMatchObject({ httpOnly: true, path: "/", sameSite: "lax" });
    // The admin created from the environment must change the password first (ACC-D7).
    expect(await getScope(sessionHeaders())).toMatchObject({ status: "password-change-required" });
    // The session records the browser that signed in, not the server's own fetch.
    const token = decodeURIComponent((jar.get(SESSION) as { value: string }).value).split(".")[0] as string;
    const [row] = await getDb().execute<{ user_agent: string | null }>(sql`select user_agent from acc_session where token = ${token}`);
    expect(row?.user_agent).toBe("test");
  });

  it("answers a wrong password, an unknown email and a malformed one alike, without a cookie", async () => {
    for (const input of [
      { email: ADMIN_EMAIL, password: "wrong-password" },
      { email: "nobody@example.test", password: "wrong-password" },
      { email: "not an email", password: "wrong-password" },
    ]) {
      expect(await signIn(fromNewAddress(), input)).toEqual({ status: "invalid" });
    }
    expect(jar.size).toBe(0);
  });

  it("is rate-limited per client address, whether the account exists or not, and the right password included", async () => {
    const address = fromNewAddress();
    for (let i = 0; i < 10; i++) {
      const email = i % 2 ? ADMIN_EMAIL : `nobody-${i}@example.test`;
      expect(await signIn(address, { email, password: "wrong-password" })).toEqual({ status: "invalid" });
    }
    for (const email of [ADMIN_EMAIL, "nobody@example.test"]) {
      expect(await signIn(address, { email, password: "wrong-password" })).toEqual({ status: "rate_limited" });
    }
    expect(await signIn(address, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).toEqual({ status: "rate_limited" });
    expect(jar.size).toBe(0);
    // Only the address is limited: the same account from another one still gets in.
    expect(await signIn(fromNewAddress(), { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).toEqual({ status: "ok" });
  });
});

const blocked = async () => (await listEvents({ code: "access.sign_in_rate_limited", limit: 50 })).items;
const attempt = (address: string) =>
  signIn(new Headers({ "x-forwarded-for": `${address}, ${PROXY}` }), { email: "someone@example.test", password: "wrong-password" });

const exhaust = async (address: string) => {
  for (let i = 0; i < 10; i++) expect(await attempt(address)).toEqual({ status: "invalid" });
  expect(await attempt(address)).toEqual({ status: "rate_limited" });
};
// The event is written after the answer has left, so it is waited for.
const recorded = (count: number) => vi.waitFor(async () => expect(await blocked()).toHaveLength(count));

describe("a session more than a day old", () => {
  it("is extended only with the cookie that carries it: when the caller can write it, never on its own", async () => {
    await signIn(fromNewAddress(), { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const headers = sessionHeaders();
    const token = decodeURIComponent((jar.get(SESSION) as { value: string }).value).split(".")[0] as string;
    const daysLeft = async () => {
      const [row] = await getDb().execute<{ days: number }>(
        sql`select round(extract(epoch from expires_at - now()) / 86400)::int as days from acc_session where token = ${token}`,
      );
      return row?.days;
    };
    await getDb().execute(sql`update acc_session set expires_at = now() + interval '5 days' where token = ${token}`);
    // The cookies Better Auth answers with, which its nextCookies plugin hands to Next.js.
    let issued: string[] = [];
    const { api } = getAuth();
    const original = api.getSession;
    const spy = vi.spyOn(api, "getSession").mockImplementation((async (context: { headers: Headers }) => {
      const result = await original({ ...context, returnHeaders: true });
      issued = result.headers.getSetCookie();
      return result.response;
    }) as typeof original);
    onTestFinished(() => spy.mockRestore());

    // A page: it cannot set a cookie, so the session stays as it was for the next Server Action to extend.
    expect(await getScope(headers)).toMatchObject({ status: "password-change-required" });
    expect(await daysLeft()).toBe(5);
    expect(issued).toEqual([]);

    expect(await getScope(headers, { renew: true })).toMatchObject({ status: "password-change-required" });
    expect(await daysLeft()).toBe(7);
    expect(issued.find((cookie) => cookie.startsWith(`${SESSION}=`))).toMatch(/max-age=604800;.*httponly/i);
  });
});

describe("the sign-in limit's security event", () => {
  // Over thirty real sign-ins, each hashing a password.
  it("records one warning per window of the limit, whoever is blocked, with how many were refused and nothing about them", { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Past the window an earlier test of this file may have opened.
      vi.setSystemTime(Date.now() + 301_000);
      const before = (await blocked()).length;
      await exhaust("2001:db8:30:1::1");
      await recorded(before + 1);
      // The same address again and another one, inside the window: nothing new.
      expect(await attempt("2001:db8:30:1::1")).toEqual({ status: "rate_limited" });
      await exhaust("10.31.0.1");
      expect(await blocked()).toHaveLength(before + 1);

      vi.setSystemTime(Date.now() + 301_000);
      await exhaust("10.31.0.2");
      await recorded(before + 2);
    } finally {
      vi.useRealTimers();
    }
    // Newest first: the two silenced above and the one that opened this window.
    const [event] = await blocked();
    expect(event).toMatchObject({ level: "warn", clientId: null, subjectType: null, subjectId: null });
    expect(event?.data).toEqual({ refusedSincePrevious: 3 });
  });
});

describe("signOut", () => {
  it("ends the session and expires its cookie", async () => {
    await signIn(fromNewAddress(), { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const headers = sessionHeaders();
    jar.clear();
    await signOut(headers);
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
    expect(jar.get(SESSION)).toMatchObject({ value: "", options: { maxAge: 0 } });
  });

  it("still expires the cookie, and throws, when Better Auth does not end the session", async () => {
    // The sign-out route allows 100 requests a minute per address: the next one is refused.
    const address = fromNewAddress();
    const stale = new Headers({ cookie: `${SESSION}=not-a-session`, "x-forwarded-for": address.get("x-forwarded-for") as string });
    for (let i = 0; i < 100; i++) await signOut(stale);
    jar.clear();
    await expect(signOut(stale)).rejects.toThrow("Sign-out failed: 429");
    expect(jar.get(SESSION)).toMatchObject({ value: "", options: { maxAge: 0, path: "/" } });
  });

  it("does nothing without a session", async () => {
    await expect(signOut(new Headers())).resolves.toBeUndefined();
    await expect(signOut(new Headers({ cookie: `${SESSION}=not-a-session` }))).resolves.toBeUndefined();
  });
});