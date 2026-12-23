import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, onTestFinished, vi } from "vitest";

import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, InvalidCursorError, isUniqueViolation, runMigrations } from "@/platform/db";
import { encodeCursor } from "@/platform/db/cursor";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { installClientIpChannel } from "@/platform/http";

import {
  bootstrapAdmin,
  changeOwnPassword,
  countUsers,
  createClientUser,
  disableUser,
  enableUser,
  getScope,
  handleAuthRequest,
  listUsers,
  resetAdmin,
  revokeClientSessions,
  setTemporaryPassword,
  userNames,
} from ".";
import { getAuth } from "./internal/auth";

const BASE = process.env.BETTER_AUTH_URL as string;
// In BUBBLECHAT_TRUSTED_PROXIES (tests/integration/setup-env.ts).
const PROXY = "192.0.2.10";
const ADMIN_EMAIL = "admin@example.test";
const ADMIN_PASSWORD = "admin-password-for-tests";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

// Each sign-in comes from its own address unless a test fixes one, so the
// sign-in rate limit (per IP and path) only bites where a test wants it to.
let lastIp = 0;
const nextIp = () => `10.20.${Math.floor(++lastIp / 250)}.${(lastIp % 250) + 1}`;

/**
 * A request as Better Auth receives it from a client at `ip` behind the trusted proxy:
 * x-forwarded-for as the client IP preload leaves it, with the proxy's address appended.
 */
function authRequest(
  path: string,
  init: { method?: string; body?: unknown; ip?: string; forwardedFor?: string; cookie?: Headers } = {},
) {
  const headers = new Headers({ origin: BASE, "x-forwarded-for": init.forwardedFor ?? `${init.ip ?? nextIp()}, ${PROXY}` });
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const cookie = init.cookie?.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  return handleAuthRequest(
    new Request(`${BASE}/api/auth/${path}`, {
      method: init.method ?? "POST",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  );
}

const signInResponse = (email: string, password: string, ip?: string) =>
  authRequest("sign-in/email", { body: { email, password }, ip });

/** Signs in and returns request headers carrying the session cookie. */
async function signIn(email: string, password: string): Promise<Headers> {
  const response = await signInResponse(email, password);
  expect(response.status).toBe(200);
  const token = response.headers.getSetCookie().find((cookie) => cookie.startsWith("bubblechat.session_token="));
  expect(token).toBeDefined();
  return new Headers({ cookie: (token as string).split(";")[0] as string });
}

async function sessionsOf(userId: string): Promise<number> {
  const rows = await getDb().execute<{ n: number }>(sql`select count(*)::int as n from acc_session where user_id = ${userId}`);
  return rows[0]?.n ?? -1;
}

async function admins(): Promise<{ id: string; email: string }[]> {
  return [...(await getDb().execute<{ id: string; email: string }>(sql`select id, email from acc_user where role = 'admin'`))];
}

async function removeAdmin(): Promise<void> {
  await getDb().execute(sql`delete from acc_user where role = 'admin'`);
}

async function adminScope(): Promise<Scope> {
  await bootstrapAdmin(ADMIN_EMAIL, ADMIN_PASSWORD);
  const [admin] = await admins();
  return { kind: "admin", userId: (admin as { id: string }).id };
}

const unique = () => randomUUID().slice(0, 8);

/** A client with one user who already changed the temporary password and is signed in. */
async function activeClientUser(admin: Scope) {
  const { id: clientId } = await createClient(admin, { name: `Client ${unique()}` });
  const email = `user-${unique()}@example.test`;
  const { userId, temporaryPassword } = await createClientUser(admin, { clientId, email, name: "Ana" });
  const password = `new-password-${unique()}`;
  await changeOwnPassword(await signIn(email, temporaryPassword), { currentPassword: temporaryPassword, newPassword: password });
  return { clientId, userId, email, password, headers: await signIn(email, password) };
}

const actionsOf = async (type: string, id: string) =>
  (await auditFor({ type, id }, { limit: 20 })).items.map((entry) => `${entry.actor.type}:${entry.change.action}`).toReversed();

describe("auth routes", () => {
  it("routes only sign-in and sign-out to Better Auth", async () => {
    for (const path of [
      "sign-up/email",
      "admin/create-user",
      "update-user",
      "get-session",
      "change-password",
      "list-sessions",
      "sign-in/email/",
      "sign-in/email/../../update-user",
    ]) {
      const response = await authRequest(path, { body: {} });
      expect({ path, status: response.status }).toEqual({ path, status: 404 });
    }
    expect((await authRequest("sign-in/email", { method: "GET" })).status).toBe(404);
  });

  it("signs out", async () => {
    const admin = await adminScope();
    const headers = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(await getScope(headers)).toMatchObject({ userId: admin.userId });
    expect((await authRequest("sign-out", { cookie: headers })).status).toBe(200);
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
  });
});

describe("temporary passwords", () => {
  it("leave a new user able only to change their password, after which they get their client's scope", async () => {
    const admin = await adminScope();
    const { id: clientId } = await createClient(admin, { name: `Client ${unique()}` });
    const email = `New.User-${unique()}@Example.test`;
    const { userId, temporaryPassword } = await createClientUser(admin, { clientId, email: ` ${email} `, name: "Ana" });
    expect(temporaryPassword).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{20}$/);

    // Stored in lowercase, as Better Auth looks emails up.
    const headers = await signIn(email, temporaryPassword);
    const account = { name: "Ana", email: email.toLowerCase() };
    expect(await getScope(headers)).toEqual({ status: "password-change-required", userId, account });

    // update-user is not routed, so the flag cannot be cleared over HTTP.
    const update = await authRequest("update-user", { cookie: headers, body: { mustChangePassword: false, name: "x" } });
    expect(update.status).toBe(404);
    expect(await getScope(headers)).toMatchObject({ status: "password-change-required", userId });

    const wrong = await changeOwnPassword(headers, { currentPassword: "not-the-password", newPassword: "a-brand-new-password" }).catch((e: unknown) => e);
    expect((wrong as InvalidInputError).fields).toEqual({ currentPassword: "invalid" });
    const same = await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: temporaryPassword }).catch((e: unknown) => e);
    expect((same as InvalidInputError).fields).toEqual({ newPassword: "same_as_current" });
    const short = await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: "short" }).catch((e: unknown) => e);
    expect((short as InvalidInputError).fields).toEqual({ newPassword: "too_short" });
    const long = await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: "x".repeat(129) }).catch((e: unknown) => e);
    expect((long as InvalidInputError).fields).toEqual({ newPassword: "too_long" });
    expect(await getScope(headers)).toMatchObject({ status: "password-change-required", userId });

    await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: "a-brand-new-password" });
    // Every previous session ended with the change.
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
    expect((await signInResponse(email, temporaryPassword)).status).toBe(401);
    const fresh = await signIn(email, "a-brand-new-password");
    expect(await getScope(fresh)).toEqual({ status: "ok", scope: { kind: "client", userId, clientId }, account });

    expect(await actionsOf("user", userId)).toEqual(["admin:access.user_create", "user:access.password_change"]);
  });

  it("can be issued again by the admin, which ends the user's sessions", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const { temporaryPassword } = await setTemporaryPassword(admin, { clientId: user.clientId, userId: user.userId });
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect((await signInResponse(user.email, user.password)).status).toBe(401);
    expect(await getScope(await signIn(user.email, temporaryPassword))).toMatchObject({
      status: "password-change-required",
      userId: user.userId,
    });
  });

  it("refuses changeOwnPassword without a session", async () => {
    await expect(changeOwnPassword(new Headers(), { currentPassword: "x", newPassword: "y".repeat(12) })).rejects.toThrow(ForbiddenError);
  });
});

describe("archived clients", () => {
  it("are denied on the next request, lose their sessions on revoke, and get in again after restore and a new sign-in", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    expect(await getScope(user.headers)).toMatchObject({ status: "ok" });

    await archiveClient(admin, user.clientId);
    // Denied while its sessions still exist.
    expect(await getScope(user.headers)).toEqual({ status: "denied" });
    expect(await sessionsOf(user.userId)).toBeGreaterThan(0);
    await expect(createClientUser(admin, { clientId: user.clientId, email: `x-${unique()}@example.test`, name: "X" })).rejects.toThrow(
      new ConflictError("client_archived"),
    );

    const bystander = await activeClientUser(admin);
    const adminHeaders = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    await revokeClientSessions(admin, user.clientId);
    expect(await sessionsOf(user.userId)).toBe(0);
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    // Only that client's sessions end.
    expect(await getScope(bystander.headers)).toMatchObject({ status: "ok" });
    expect(await getScope(adminHeaders)).toMatchObject({ userId: admin.userId });
    await expect(revokeClientSessions(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(revokeClientSessions(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
    expect(await actionsOf("client", user.clientId)).toContain("admin:access.client_sessions_revoke");

    await restoreClient(admin, user.clientId);
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect(await getScope(await signIn(user.email, user.password))).toMatchObject({
      status: "ok",
      scope: { kind: "client", userId: user.userId, clientId: user.clientId },
    });
  });
});

describe("commands on one client user", () => {
  it("answer NotFoundError, changing nothing, when the user is not of the client named", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const { id: otherClient } = await createClient(admin, { name: `Client ${unique()}` });
    const elsewhere = { clientId: otherClient, userId: user.userId };
    for (const command of [setTemporaryPassword, disableUser, enableUser]) {
      await expect(command(admin, elsewhere)).rejects.toThrow(NotFoundError);
    }
    await expect(disableUser(admin, { clientId: "not-a-uuid", userId: user.userId })).rejects.toThrow(NotFoundError);
    expect(await getScope(user.headers)).toMatchObject({ status: "ok" });
    expect(await actionsOf("user", user.userId)).toEqual(["admin:access.user_create", "user:access.password_change"]);
  });

  it("return the email as stored, which is what the one-time notice shows", async () => {
    const admin = await adminScope();
    const { id: clientId } = await createClient(admin, { name: `Client ${unique()}` });
    const typed = ` Mixed.Case-${unique()}@Example.TEST `;
    const created = await createClientUser(admin, { clientId, email: typed, name: "Ana" });
    expect(created.email).toBe(typed.trim().toLowerCase());
    expect((await setTemporaryPassword(admin, { clientId, userId: created.userId })).email).toBe(created.email);
  });
});

describe("disabled users", () => {
  it("are denied and lose their sessions until enabled again", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const target = { clientId: user.clientId, userId: user.userId };
    await disableUser(admin, target);
    await disableUser(admin, target);
    expect(await sessionsOf(user.userId)).toBe(0);
    const whileDisabled = await signIn(user.email, user.password);
    expect(await getScope(whileDisabled)).toEqual({ status: "denied" });

    await enableUser(admin, target);
    // A session opened while disabled does not come back to life.
    expect(await getScope(whileDisabled)).toEqual({ status: "anonymous" });
    expect(await getScope(await signIn(user.email, user.password))).toMatchObject({ status: "ok" });
    expect(await actionsOf("user", user.userId)).toEqual([
      "admin:access.user_create",
      "user:access.password_change",
      "admin:access.user_disable",
      "admin:access.user_enable",
    ]);
  });
});

describe("the single admin", () => {
  beforeEach(() => removeAdmin());

  it("is created once, also when several processes start together", async () => {
    await Promise.all([1, 2, 3, 4].map(() => bootstrapAdmin(ADMIN_EMAIL, ADMIN_PASSWORD)));
    await bootstrapAdmin("someone-else@example.test", "another-password-123");
    const [admin, ...others] = await admins();
    expect(others).toEqual([]);
    expect(admin?.email).toBe(ADMIN_EMAIL);
    expect(await actionsOf("user", admin?.id as string)).toEqual(["system:access.admin_create"]);

    // ADMIN_PASSWORD only opens the way to choosing another password.
    const first = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(await getScope(first)).toMatchObject({ status: "password-change-required", userId: admin?.id });
    await changeOwnPassword(first, { currentPassword: ADMIN_PASSWORD, newPassword: "the-admin-own-password" });
    expect((await signInResponse(ADMIN_EMAIL, ADMIN_PASSWORD)).status).toBe(401);
    expect(await getScope(await signIn(ADMIN_EMAIL, "the-admin-own-password"))).toMatchObject({
      status: "ok",
      scope: { kind: "admin", userId: admin?.id },
    });
  });

  it("is stored with a lowercase email", async () => {
    await bootstrapAdmin(" Admin@Example.TEST ", ADMIN_PASSWORD);
    expect((await admins()).map((admin) => admin.email)).toEqual([ADMIN_EMAIL]);
  });

  it("cannot be doubled by the database", async () => {
    await bootstrapAdmin(ADMIN_EMAIL, ADMIN_PASSWORD);
    const error = await getDb()
      .execute(sql`insert into acc_user (name, email, role) values ('Second', ${`second-${unique()}@example.test`}, 'admin')`)
      .catch((e: unknown) => e);
    expect(isUniqueViolation(error, "acc_user_single_admin")).toBe(true);
  });

  it("is never created over a client user's email", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    await removeAdmin();
    await expect(bootstrapAdmin(user.email, ADMIN_PASSWORD)).rejects.toThrow(new ConflictError("admin_email_taken"));
    expect(await admins()).toEqual([]);
  });

  it("is out of reach of the client-user commands", async () => {
    const admin = await adminScope();
    const sneaky = { clientId: randomUUID(), email: `a-${unique()}@example.test`, name: "A", role: "admin" };
    const error = await createClientUser(admin, sneaky).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidInputError);
    const { id: clientId } = await createClient(admin, { name: `Client ${unique()}` });
    for (const command of [setTemporaryPassword, disableUser, enableUser]) {
      await expect(command(admin, { clientId, userId: admin.userId })).rejects.toThrow(NotFoundError);
      await expect(command(admin, { clientId, userId: "not-a-uuid" })).rejects.toThrow(NotFoundError);
      await expect(command(admin, { clientId, userId: randomUUID() })).rejects.toThrow(NotFoundError);
    }
  });
});

describe("reset-admin", () => {
  it("replaces the admin's password with a temporary one and ends the admin's sessions", async () => {
    const admin = await adminScope();
    const headers = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);

    const temporary = await resetAdmin();
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
    expect((await signInResponse(ADMIN_EMAIL, ADMIN_PASSWORD)).status).toBe(401);
    const fresh = await signIn(ADMIN_EMAIL, temporary);
    expect(await getScope(fresh)).toMatchObject({ status: "password-change-required", userId: admin.userId });

    await changeOwnPassword(fresh, { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
    expect(await getScope(await signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toMatchObject({ status: "ok", scope: admin });
    expect(await actionsOf("user", admin.userId)).toEqual([
      "system:access.admin_create",
      "system:access.admin_reset",
      "admin:access.password_change",
    ]);
  });

  it("fails clearly when there is no admin yet", async () => {
    await removeAdmin();
    await expect(resetAdmin()).rejects.toThrow(NotFoundError);
  });
});

describe("client scopes", () => {
  it("cannot run admin commands", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const client: Scope = { kind: "client", userId: user.userId, clientId: user.clientId };
    await expect(createClientUser(client, { clientId: user.clientId, email: `b-${unique()}@example.test`, name: "B" })).rejects.toThrow(
      ForbiddenError,
    );
    const target = { clientId: user.clientId, userId: user.userId };
    await expect(setTemporaryPassword(client, target)).rejects.toThrow(ForbiddenError);
    await expect(disableUser(client, target)).rejects.toThrow(ForbiddenError);
    await expect(revokeClientSessions(client, user.clientId)).rejects.toThrow(ForbiddenError);
  });

  it("list their own client's users whatever client they name; the admin must name one", async () => {
    const admin = await adminScope();
    const a = await activeClientUser(admin);
    const b = await activeClientUser(admin);
    const asA: Scope = { kind: "client", userId: a.userId, clientId: a.clientId };
    const page = await listUsers(asA, { clientId: b.clientId, limit: 10 });
    expect(page.items.map((user) => user.id)).toEqual([a.userId]);
    expect(page.items[0]).toEqual({
      id: a.userId,
      email: a.email,
      name: "Ana",
      mustChangePassword: false,
      disabled: false,
      createdAt: expect.any(Date),
    });
    expect((await listUsers(admin, { clientId: b.clientId, limit: 10 })).items.map((user) => user.id)).toEqual([b.userId]);
    const error = await listUsers(admin, { limit: 10 }).catch((e: unknown) => e);
    expect((error as InvalidInputError).fields).toEqual({ clientId: "required" });
    expect((await listUsers(admin, { clientId: "not-a-uuid", limit: 10 })).total).toBe(0);
    // A well-formed cursor whose id is not a uuid never reaches Postgres.
    const foreignId = encodeCursor({ at: "2026-12-08T10:15:30.123456Z", id: "abc" }, a.clientId);
    await expect(listUsers(asA, { cursor: foreignId, limit: 10 })).rejects.toThrow(InvalidCursorError);
    expect((await listUsers(admin, { clientId: a.clientId, search: "%", limit: 10 })).total).toBe(0);
    expect((await listUsers(admin, { clientId: a.clientId, search: a.email.slice(0, 10).toUpperCase(), limit: 10 })).total).toBe(1);
  });
});

const median = (values: number[]) => values.toSorted((x, y) => x - y)[Math.floor(values.length / 2)] as number;

async function timedSignIn(email: string, password: string) {
  const start = performance.now();
  const response = await signInResponse(email, password);
  return { ms: performance.now() - start, status: response.status, body: await response.text() };
}

describe("sign-in failures", () => {
  it("answer a wrong password and an unknown email alike, in comparable time", async () => {
    await adminScope();
    const wrong: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 7; i++) {
      const a = await timedSignIn(ADMIN_EMAIL, `wrong-password-${i}`);
      const b = await timedSignIn(`nobody-${i}@example.test`, `wrong-password-${i}`);
      expect(a.status).toBe(401);
      expect(b.status).toBe(401);
      expect(a.body).toBe(b.body);
      wrong.push(a.ms);
      unknown.push(b.ms);
    }
    // Both paths hash once; the bounds are loose so scheduling noise does not fail the run.
    const ratio = median(wrong) / median(unknown);
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it("are rate-limited per address with the same answer for both cases", async () => {
    await adminScope();
    const ip = nextIp();
    for (let i = 0; i < 10; i++) {
      const response = await signInResponse(i % 2 ? ADMIN_EMAIL : `nobody-${i}@example.test`, "wrong-password", ip);
      expect(response.status).toBe(401);
    }
    const limitedWrong = await signInResponse(ADMIN_EMAIL, "wrong-password", ip);
    const limitedUnknown = await signInResponse("nobody@example.test", "wrong-password", ip);
    const limitedRight = await signInResponse(ADMIN_EMAIL, ADMIN_PASSWORD, ip);
    for (const response of [limitedWrong, limitedUnknown, limitedRight]) {
      expect(response.status).toBe(429);
      expect(Number(response.headers.get("x-retry-after"))).toBeGreaterThan(0);
    }
    const bodies = await Promise.all([limitedWrong.text(), limitedUnknown.text(), limitedRight.text()]);
    expect(new Set(bodies).size).toBe(1);
    // Another address is not affected.
    expect((await signInResponse(ADMIN_EMAIL, ADMIN_PASSWORD)).status).toBe(200);
  });
});

/** A real HTTP server in front of handleAuthRequest, so requests carry a TCP peer (127.0.0.1). */
async function withAuthServer(run: (origin: string) => Promise<void>): Promise<void> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === "string" && name !== "host" && name !== "connection") headers.set(name, value);
      }
      const response = await handleAuthRequest(
        new Request(`${BASE}${req.url}`, { method: req.method, headers, body: chunks.length > 0 ? Buffer.concat(chunks) : undefined }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("the client address of the sign-in rate limit", () => {
  it("is the TCP peer of a direct connection, whatever X-Forwarded-For the client forges", async () => {
    await adminScope();
    // What the Docker image loads before the server (node --import ./cli/client-ip-preload.mjs).
    installClientIpChannel();
    await withAuthServer(async (origin) => {
      const attempt = (forged: string) =>
        fetch(`${origin}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": forged },
          body: JSON.stringify({ email: ADMIN_EMAIL, password: "wrong-password" }),
        });
      for (let i = 1; i <= 10; i++) expect((await attempt(`198.51.100.${i}`)).status).toBe(401);
      expect((await attempt("198.51.100.11")).status).toBe(429);
      expect((await attempt(`198.51.100.12, ${PROXY}`)).status).toBe(429);
    });
  });

  it("is the address the trusted proxy saw, not the proxy's nor one the client forged before it", async () => {
    await adminScope();
    const client = "203.0.113.7";
    for (let i = 1; i <= 10; i++) {
      // The client sent a forged X-Forwarded-For; the proxy appended the address it saw.
      const response = await authRequest("sign-in/email", {
        body: { email: ADMIN_EMAIL, password: "wrong-password" },
        forwardedFor: `198.51.100.${i}, ${client}, ${PROXY}`,
      });
      expect(response.status).toBe(401);
    }
    const limited = await authRequest("sign-in/email", {
      body: { email: ADMIN_EMAIL, password: "wrong-password" },
      forwardedFor: `${client}, ${PROXY}`,
    });
    expect(limited.status).toBe(429);
    // Another visitor behind the same proxy keeps its own budget.
    const other = await authRequest("sign-in/email", {
      body: { email: ADMIN_EMAIL, password: "wrong-password" },
      forwardedFor: `203.0.113.8, ${PROXY}`,
    });
    expect(other.status).toBe(401);
  });
});

/** Runs `action` once, inside the next password check: after the stored hash was read, before anything is written. */
async function duringPasswordCheck(action: () => Promise<unknown>, run: () => Promise<unknown>): Promise<unknown> {
  const { password } = await getAuth().$context;
  const verify = password.verify;
  const spy = vi.spyOn(password, "verify").mockImplementationOnce(async (input) => {
    const valid = await verify(input);
    await action();
    return valid;
  });
  try {
    const result = await run().catch((error: unknown) => error);
    expect(spy).toHaveBeenCalled();
    return result;
  } finally {
    spy.mockRestore();
  }
}

async function newClientUser(admin: Scope) {
  const { id: clientId } = await createClient(admin, { name: `Client ${unique()}` });
  const email = `user-${unique()}@example.test`;
  const created = await createClientUser(admin, { clientId, email, name: "Ana" });
  return { ...created, clientId, email, headers: await signIn(email, created.temporaryPassword) };
}

/** Request headers sending back every cookie a response set. */
const requestCookies = (response: Headers) =>
  new Headers({ cookie: response.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") });

const wrongPasswordChange = (headers: Headers) =>
  changeOwnPassword(headers, { currentPassword: "not-the-password", newPassword: "whatever-new-password" }).catch((e: unknown) => e);

describe("changeOwnPassword", () => {
  it("replaces every session with a new one and clears the obligation", async () => {
    const admin = await adminScope();
    const user = await newClientUser(admin);
    await signIn(user.email, user.temporaryPassword);
    await changeOwnPassword(user.headers, { currentPassword: user.temporaryPassword, newPassword: "a-brand-new-password" });
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect(await sessionsOf(user.userId)).toBe(1);
    expect(await getScope(await signIn(user.email, "a-brand-new-password"))).toMatchObject({ status: "ok" });
  });

  it.each([
    { rememberMe: true, persistent: true },
    { rememberMe: false, persistent: false },
  ])("gives the new session a cookie that lasts as the person chose (rememberMe: $rememberMe)", async ({ rememberMe, persistent }) => {
    const user = await newClientUser(await adminScope());
    const signedIn = await authRequest("sign-in/email", { body: { email: user.email, password: user.temporaryPassword, rememberMe } });
    const headers = requestCookies(signedIn.headers);
    let issued = new Headers();
    const api = getAuth().api;
    const original = api.signInEmail;
    const spy = vi.spyOn(api, "signInEmail").mockImplementationOnce((async (context: { body: { email: string; password: string }; headers: Headers }) => {
      const result = await original({ ...context, returnHeaders: true });
      issued = result.headers;
      return result.response;
    }) as typeof original);
    onTestFinished(() => spy.mockRestore());

    await changeOwnPassword(headers, { currentPassword: user.temporaryPassword, newPassword: "a-brand-new-password" });
    const session = issued.getSetCookie().find((cookie) => cookie.startsWith("bubblechat.session_token="));
    expect(/;\s*max-age=/i.test(session ?? "")).toBe(persistent);
    expect(await getScope(requestCookies(issued))).toMatchObject({ status: "ok" });
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
  });

  it("writes nothing over a temporary password the admin issued after the current one was checked", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    let issued = "";
    const error = await duringPasswordCheck(
      async () => void ({ temporaryPassword: issued } = await setTemporaryPassword(admin, { clientId: user.clientId, userId: user.userId })),
      () => changeOwnPassword(user.headers, { currentPassword: user.password, newPassword: "a-brand-new-password" }),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await sessionsOf(user.userId)).toBe(0);
    expect((await signInResponse(user.email, "a-brand-new-password")).status).toBe(401);
    expect(await getScope(await signIn(user.email, issued))).toMatchObject({ status: "password-change-required", userId: user.userId });
    expect((await actionsOf("user", user.userId)).at(-1)).toBe("admin:access.user_password_reset");
  });

  it("writes nothing over a reset-admin run after the current password was checked", async () => {
    await removeAdmin();
    // The other tests bootstrap an admin whose password is ADMIN_PASSWORD.
    onTestFinished(removeAdmin);
    const admin = await adminScope();
    const headers = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    let issued = "";
    const error = await duringPasswordCheck(
      async () => void (issued = await resetAdmin()),
      () => changeOwnPassword(headers, { currentPassword: ADMIN_PASSWORD, newPassword: "a-brand-new-password" }),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((await signInResponse(ADMIN_EMAIL, "a-brand-new-password")).status).toBe(401);
    expect(await getScope(await signIn(ADMIN_EMAIL, issued))).toMatchObject({ status: "password-change-required", userId: admin.userId });
  });

  it("keeps the obligation of a temporary password the admin issued right after the change, before its new session", async () => {
    const admin = await adminScope();
    const user = await newClientUser(admin);
    let issued = "";
    const api = getAuth().api;
    const original = api.signInEmail;
    const spy = vi.spyOn(api, "signInEmail").mockImplementationOnce((async (context: Parameters<typeof original>[0]) => {
      ({ temporaryPassword: issued } = await setTemporaryPassword(admin, { clientId: user.clientId, userId: user.userId }));
      return original(context);
    }) as typeof original);
    onTestFinished(() => spy.mockRestore());
    await expect(
      changeOwnPassword(user.headers, { currentPassword: user.temporaryPassword, newPassword: "a-brand-new-password" }),
    ).rejects.toThrow(ForbiddenError);
    expect(await sessionsOf(user.userId)).toBe(0);
    expect(await getScope(await signIn(user.email, issued))).toMatchObject({ status: "password-change-required", userId: user.userId });
  });

  it("changes nothing when the session ends after the current password was checked", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const error = await duringPasswordCheck(
      () => getDb().execute(sql`delete from acc_session where user_id = ${user.userId}`),
      () => changeOwnPassword(user.headers, { currentPassword: user.password, newPassword: "a-brand-new-password" }),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await getScope(await signIn(user.email, user.password))).toMatchObject({ status: "ok" });
  });

  it("ends every session after five wrong current passwords in a row; a right one starts the count again", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    for (let i = 0; i < 4; i++) expect(await wrongPasswordChange(user.headers)).toBeInstanceOf(InvalidInputError);
    await changeOwnPassword(user.headers, { currentPassword: user.password, newPassword: "the-second-password" });
    const headers = await signIn(user.email, "the-second-password");
    const other = await signIn(user.email, "the-second-password");

    for (let i = 0; i < 4; i++) expect(await wrongPasswordChange(headers)).toBeInstanceOf(InvalidInputError);
    expect(await getScope(headers)).toMatchObject({ status: "ok" });
    expect(await wrongPasswordChange(headers)).toBeInstanceOf(InvalidInputError);
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
    expect(await getScope(other)).toEqual({ status: "anonymous" });
    expect(await actionsOf("user", user.userId)).toContain("system:access.sessions_revoke_password_failures");
  });
});
async function newUsers(admin: Scope, count: number): Promise<string> {
  const { id } = await createClient(admin, { name: `Client ${unique()}` });
  for (let i = 0; i < count; i++) await createClientUser(admin, { clientId: id, email: `u${i}-${unique()}@example.test`, name: "Ana" });
  return id;
}

describe("countUsers", () => {
  it("counts each named client's users from one read, the same as listUsers, leaving out clients with none", async () => {
    const admin = await adminScope();
    const [a, b, none] = [await newUsers(admin, 3), await newUsers(admin, 1), await newUsers(admin, 0)];
    // A disabled user is still a user of the client, as in the list.
    const [first] = (await listUsers(admin, { clientId: a, limit: 1 })).items;
    await disableUser(admin, { clientId: a, userId: (first as { id: string }).id });

    expect(await countUsers(admin, { clientIds: [a, b, none, randomUUID()] })).toEqual({ [a]: 3, [b]: 1 });
    for (const [id, total] of [[a, 3], [b, 1], [none, 0]] as const) {
      expect((await listUsers(admin, { clientId: id, limit: 1 })).total).toBe(total);
    }
  });

  it("gives a client user only its own client's count, whatever ids it names", async () => {
    const admin = await adminScope();
    const [a, b] = [await newUsers(admin, 2), await newUsers(admin, 1)];
    const asA: Scope = { kind: "client", userId: randomUUID(), clientId: a };
    expect(await countUsers(asA, { clientIds: [a, b] })).toEqual({ [a]: 2 });
    expect(await countUsers(asA, { clientIds: [b] })).toEqual({});
  });

  it("answers nothing for no ids or a malformed one, and refuses more ids than a page holds", async () => {
    const admin = await adminScope();
    expect(await countUsers(admin, { clientIds: [] })).toEqual({});
    expect(await countUsers(admin, { clientIds: ["not-a-uuid", "' or 1=1 --"] })).toEqual({});
    await expect(countUsers(admin, { clientIds: Array.from({ length: 201 }, () => randomUUID()) })).rejects.toThrow(InvalidInputError);
  });
});

describe("userNames", () => {
  it("names the admin and client users by id, leaving out unknown and malformed ids", async () => {
    const admin = await adminScope();
    const clientId = await newUsers(admin, 0);
    const created = await createClientUser(admin, { clientId, email: `ana-${unique()}@example.test`, name: "Ana Pérez" });
    const adminId = (admin as { userId: string }).userId;

    const names = await userNames(admin, [adminId, created.userId, randomUUID(), "not-a-uuid", "' or 1=1 --"]);
    expect(names.toSorted((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { id: adminId, name: "Admin", kind: "admin" },
      { id: created.userId, name: "Ana Pérez", kind: "user" },
    ]);
    expect(await userNames(admin, [])).toEqual([]);
    expect(await userNames(admin, ["not-a-uuid"])).toEqual([]);
  });

  it("refuses a client scope and more ids than a page holds", async () => {
    const admin = await adminScope();
    const asClient: Scope = { kind: "client", userId: randomUUID(), clientId: randomUUID() };
    await expect(userNames(asClient, [(admin as { userId: string }).userId])).rejects.toThrow(ForbiddenError);
    await expect(userNames(admin, Array.from({ length: 201 }, () => randomUUID()))).rejects.toThrow(InvalidInputError);
  });
});
