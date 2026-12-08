import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, isUniqueViolation, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  bootstrapAdmin,
  changeOwnPassword,
  createClientUser,
  disableUser,
  enableUser,
  getScope,
  handleAuthRequest,
  listUsers,
  resetAdmin,
  revokeClientSessions,
  setTemporaryPassword,
} from ".";

const BASE = process.env.BETTER_AUTH_URL as string;
const IP_HEADER = process.env.BUBBLECHAT_CLIENT_IP_HEADER as string;
const ADMIN_EMAIL = "admin@example.test";
const ADMIN_PASSWORD = "admin-password-for-tests";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

// Each sign-in comes from its own address unless a test fixes one, so the
// sign-in rate limit (per IP and path) only bites where a test wants it to.
let lastIp = 0;
const nextIp = () => `10.20.${Math.floor(++lastIp / 250)}.${(lastIp % 250) + 1}`;

function authRequest(path: string, init: { method?: string; body?: unknown; ip?: string; cookie?: Headers } = {}) {
  const headers = new Headers({ origin: BASE, [IP_HEADER]: init.ip ?? nextIp() });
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
    expect(await getScope(headers)).toEqual({ status: "ok", scope: admin });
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
    expect(await getScope(headers)).toEqual({ status: "password-change-required", userId });

    // update-user is not routed, so the flag cannot be cleared over HTTP.
    const update = await authRequest("update-user", { cookie: headers, body: { mustChangePassword: false, name: "x" } });
    expect(update.status).toBe(404);
    expect(await getScope(headers)).toEqual({ status: "password-change-required", userId });

    const wrong = await changeOwnPassword(headers, { currentPassword: "not-the-password", newPassword: "a-brand-new-password" }).catch((e: unknown) => e);
    expect((wrong as InvalidInputError).fields).toEqual({ currentPassword: "invalid" });
    const same = await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: temporaryPassword }).catch((e: unknown) => e);
    expect((same as InvalidInputError).fields).toEqual({ newPassword: "same_as_current" });
    const short = await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: "short" }).catch((e: unknown) => e);
    expect((short as InvalidInputError).fields).toEqual({ newPassword: "too_short" });
    expect(await getScope(headers)).toEqual({ status: "password-change-required", userId });

    await changeOwnPassword(headers, { currentPassword: temporaryPassword, newPassword: "a-brand-new-password" });
    // Every previous session ended with the change.
    expect(await getScope(headers)).toEqual({ status: "anonymous" });
    expect((await signInResponse(email, temporaryPassword)).status).toBe(401);
    const fresh = await signIn(email, "a-brand-new-password");
    expect(await getScope(fresh)).toEqual({ status: "ok", scope: { kind: "client", userId, clientId } });

    expect(await actionsOf("user", userId)).toEqual(["admin:access.user_create", "user:access.password_change"]);
  });

  it("can be issued again by the admin, which ends the user's sessions", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    const { temporaryPassword } = await setTemporaryPassword(admin, user.userId);
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect((await signInResponse(user.email, user.password)).status).toBe(401);
    expect(await getScope(await signIn(user.email, temporaryPassword))).toEqual({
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

    await revokeClientSessions(admin, user.clientId);
    expect(await sessionsOf(user.userId)).toBe(0);
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect(await actionsOf("client", user.clientId)).toContain("admin:access.client_sessions_revoke");

    await restoreClient(admin, user.clientId);
    expect(await getScope(user.headers)).toEqual({ status: "anonymous" });
    expect(await getScope(await signIn(user.email, user.password))).toEqual({
      status: "ok",
      scope: { kind: "client", userId: user.userId, clientId: user.clientId },
    });
  });
});

describe("disabled users", () => {
  it("are denied and lose their sessions until enabled again", async () => {
    const admin = await adminScope();
    const user = await activeClientUser(admin);
    await disableUser(admin, user.userId);
    await disableUser(admin, user.userId);
    expect(await sessionsOf(user.userId)).toBe(0);
    expect(await getScope(await signIn(user.email, user.password))).toEqual({ status: "denied" });

    await enableUser(admin, user.userId);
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
    expect(await getScope(await signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toEqual({
      status: "ok",
      scope: { kind: "admin", userId: admin?.id },
    });
    expect(await actionsOf("user", admin?.id as string)).toEqual(["system:access.admin_create"]);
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
    for (const command of [setTemporaryPassword, disableUser, enableUser]) {
      await expect(command(admin, admin.userId)).rejects.toThrow(NotFoundError);
      await expect(command(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
      await expect(command(admin, randomUUID())).rejects.toThrow(NotFoundError);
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
    expect(await getScope(fresh)).toEqual({ status: "password-change-required", userId: admin.userId });

    await changeOwnPassword(fresh, { currentPassword: temporary, newPassword: ADMIN_PASSWORD });
    expect(await getScope(await signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toEqual({ status: "ok", scope: admin });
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
    await expect(setTemporaryPassword(client, user.userId)).rejects.toThrow(ForbiddenError);
    await expect(disableUser(client, user.userId)).rejects.toThrow(ForbiddenError);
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