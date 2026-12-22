import { and, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { isAPIError } from "better-auth/api";
import { parseCookies } from "better-auth/cookies/utils";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

import { clientStatus } from "@/cores/clients";
import { record } from "@/platform/audit";
import { containsPattern, getDb, isForeignKeyViolation, isUniqueViolation, type Executor } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import {
  actorOf,
  assertAdmin,
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  isUuid,
  NotFoundError,
  parseInput,
  type Scope,
} from "@/platform/domain";

import { getAuth, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./internal/auth";
import { getCredential, setCredential } from "./internal/credentials";
import { generateTemporaryPassword } from "./internal/passwords";
import { accSession, accUser } from "./schema";
import { getScope } from "./session";

export interface ClientUser {
  id: string;
  email: string;
  name: string;
  mustChangePassword: boolean;
  disabled: boolean;
  createdAt: Date;
}

const newUserSchema = z.strictObject({
  clientId: z.string().refine(isUuid, "invalid"),
  email: z.string().trim().toLowerCase().max(254, "too_long").pipe(z.email("invalid")),
  name: z.string().trim().min(1, "required").max(120, "too_long"),
});

const listSchema = z.strictObject({
  clientId: z.string().max(64).optional(),
  search: z.string().trim().max(254, "too_long").optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListUsersInput = z.input<typeof listSchema>;

const passwordChangeSchema = z
  .strictObject({
    currentPassword: z.string().min(1, "required").max(MAX_PASSWORD_LENGTH, "too_long"),
    newPassword: z.string().min(MIN_PASSWORD_LENGTH, "too_short").max(MAX_PASSWORD_LENGTH, "too_long"),
  })
  .refine((input) => input.newPassword !== input.currentPassword, { message: "same_as_current", path: ["newPassword"] });

const userSubject = (id: string, clientId: string) => ({ type: "user", id, clientId });

/** One user of one client: commands on a user name both, and a user of another client is NotFoundError. */
export interface ClientUserRef {
  clientId: string;
  userId: string;
}

/**
 * Creates a user of an active client with a temporary password the user must
 * change on first sign-in. The email is unique across the instance:
 * ConflictError("email_taken") says nothing more about who has it. Returns the
 * email as stored (trimmed, lowercase).
 */
export async function createClientUser(
  scope: Scope,
  input: { clientId: string; email: string; name: string },
): Promise<{ userId: string; temporaryPassword: string; email: string }> {
  assertAdmin(scope);
  const { clientId, email, name } = parseInput(newUserSchema, input);
  // Read outside the transaction: if the client is archived right after, its new user is
  // still denied on every request, because getScope checks the client's status each time.
  const status = await clientStatus(clientId);
  if (status === null) throw new NotFoundError();
  if (status !== "active") throw new ConflictError("client_archived");
  const temporaryPassword = generateTemporaryPassword();
  const hash = await hashPassword(temporaryPassword);
  try {
    const userId = await getDb().transaction(async (tx) => {
      const [user] = await tx
        .insert(accUser)
        .values({ name, email, emailVerified: true, role: "user", clientId, mustChangePassword: true })
        .returning({ id: accUser.id });
      if (!user) throw new Error("insert returned no row");
      await setCredential(tx, user.id, hash);
      await record(actorOf(scope), userSubject(user.id, clientId), { action: "access.user_create", fields: ["email", "name"] }, tx);
      return user.id;
    });
    return { userId, temporaryPassword, email };
  } catch (error) {
    if (isUniqueViolation(error, "acc_user_email_key")) throw new ConflictError("email_taken");
    if (isForeignKeyViolation(error)) throw new NotFoundError();
    throw error;
  }
}

/**
 * Runs an admin command on one client user, locked. The admin, a user of another
 * client, and a malformed or unknown id are all NotFoundError.
 */
async function withClientUser<T>(
  scope: Scope,
  { clientId, userId }: ClientUserRef,
  run: (tx: Executor, user: { id: string; clientId: string; email: string; disabledAt: Date | null }) => Promise<T>,
): Promise<T> {
  assertAdmin(scope);
  if (!isUuid(userId) || !isUuid(clientId)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ id: accUser.id, email: accUser.email, disabledAt: accUser.disabledAt })
      .from(accUser)
      .where(and(eq(accUser.id, userId), eq(accUser.role, "user"), eq(accUser.clientId, clientId)))
      .for("update");
    if (!user) throw new NotFoundError();
    return run(tx, { ...user, clientId });
  });
}

/**
 * A new temporary password for a client user, who must change it; their sessions end.
 * Returns it with the user's stored email. The admin uses reset-admin.
 */
export async function setTemporaryPassword(scope: Scope, target: ClientUserRef): Promise<{ temporaryPassword: string; email: string }> {
  const temporaryPassword = generateTemporaryPassword();
  const hash = await hashPassword(temporaryPassword);
  const email = await withClientUser(scope, target, async (tx, user) => {
    await setCredential(tx, user.id, hash);
    await tx.update(accUser).set({ mustChangePassword: true, updatedAt: sql`now()` }).where(eq(accUser.id, user.id));
    await tx.delete(accSession).where(eq(accSession.userId, user.id));
    await record(actorOf(scope), userSubject(user.id, user.clientId), { action: "access.user_password_reset", fields: ["password"] }, tx);
    return user.email;
  });
  return { temporaryPassword, email };
}

/** Blocks a client user and ends their sessions. Disabling a disabled user changes nothing. */
export async function disableUser(scope: Scope, target: ClientUserRef): Promise<void> {
  await withClientUser(scope, target, async (tx, user) => {
    if (user.disabledAt) return;
    await tx.update(accUser).set({ disabledAt: sql`now()`, updatedAt: sql`now()` }).where(eq(accUser.id, user.id));
    await tx.delete(accSession).where(eq(accSession.userId, user.id));
    await record(actorOf(scope), userSubject(user.id, user.clientId), { action: "access.user_disable", fields: ["disabledAt"] }, tx);
  });
}

/** Unblocks a client user. Sessions opened while disabled end: the user signs in again. */
export async function enableUser(scope: Scope, target: ClientUserRef): Promise<void> {
  await withClientUser(scope, target, async (tx, user) => {
    if (!user.disabledAt) return;
    await tx.update(accUser).set({ disabledAt: null, updatedAt: sql`now()` }).where(eq(accUser.id, user.id));
    await tx.delete(accSession).where(eq(accSession.userId, user.id));
    await record(actorOf(scope), userSubject(user.id, user.clientId), { action: "access.user_enable", fields: ["disabledAt"] }, tx);
  });
}

/** Wrong current passwords in a row before every session of the user ends (a password change skips the rate limiter). */
const MAX_PASSWORD_FAILURES = 5;

/**
 * Changes the caller's own password (admin or client user, also while a change
 * is required) and clears the obligation to change it. Every session of the user
 * is replaced with a new one, whose cookie nextCookies sets in a Server Action.
 * ForbiddenError, writing nothing, when the password was replaced or the session
 * ended while the current password was being checked. After 5 wrong current
 * passwords in a row, every session of the user ends.
 */
export async function changeOwnPassword(
  headers: Headers,
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  const result = await getScope(headers);
  const userId = result.status === "ok" ? result.scope.userId : result.status === "password-change-required" ? result.userId : null;
  if (userId === null) throw new ForbiddenError();
  const { currentPassword, newPassword } = parseInput(passwordChangeSchema, input);
  const auth = getAuth();
  const current = await auth.api.getSession({ headers });
  if (!current) throw new ForbiddenError();
  const checkedHash = await getCredential(getDb(), userId);
  if (checkedHash === null) throw new Error("Password change failed: the user has no password");
  const { password, authCookies } = await auth.$context;
  if (!(await password.verify({ hash: checkedHash, password: currentPassword }))) {
    await countPasswordFailure(userId);
    throw new InvalidInputError({ currentPassword: "invalid" });
  }
  const newHash = await hashPassword(newPassword);
  // Hashing is slow, so it runs before the lock. setTemporaryPassword and resetAdmin replace the
  // password and delete the sessions under this same row lock: whatever they wrote meanwhile stays.
  const email = await getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ role: accUser.role, clientId: accUser.clientId, email: accUser.email })
      .from(accUser)
      .where(eq(accUser.id, userId))
      .for("update");
    const [session] = await tx
      .select({ id: accSession.id })
      .from(accSession)
      .where(and(eq(accSession.id, current.session.id), eq(accSession.userId, userId)));
    if (!user || !session || (await getCredential(tx, userId)) !== checkedHash) throw new ForbiddenError();
    await setCredential(tx, userId, newHash);
    await tx.delete(accSession).where(eq(accSession.userId, userId));
    await tx
      .update(accUser)
      .set({ passwordFailures: 0, mustChangePassword: false, updatedAt: sql`now()` })
      .where(eq(accUser.id, userId));
    const actor = { type: user.role === "admin" ? "admin" : "user", id: userId } as const;
    const subject = user.clientId ? userSubject(userId, user.clientId) : { type: "user", id: userId };
    await record(actor, subject, { action: "access.password_change", fields: ["password"] }, tx);
    return user.email;
  });
  // After the commit: Better Auth uses its own connection, and its session insert would wait for the row lock.
  // A session opened with rememberMe off carries Better Auth's dont_remember cookie; the new one stays the same kind.
  const rememberMe = !parseCookies(headers.get("cookie") ?? "").has(authCookies.dontRememberToken.name);
  try {
    await auth.api.signInEmail({ body: { email, password: newPassword, rememberMe }, headers });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    // The password was replaced again right after the change.
    if (error.statusCode === 401) throw new ForbiddenError();
    const code = error.body?.code;
    // Codes only, and no cause: Better Auth error bodies can carry request details.
    // oxlint-disable-next-line eslint/preserve-caught-error
    throw new Error(`Sign-in after a password change failed: ${error.statusCode} ${typeof code === "string" ? code : ""}`.trim());
  }
}

/** Counts a wrong current password; the fifth in a row ends every session of the user. */
async function countPasswordFailure(userId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [user] = await tx
      .update(accUser)
      .set({ passwordFailures: sql`${accUser.passwordFailures} + 1` })
      .where(eq(accUser.id, userId))
      .returning({ failures: accUser.passwordFailures, clientId: accUser.clientId });
    if (!user || user.failures < MAX_PASSWORD_FAILURES) return;
    await tx.update(accUser).set({ passwordFailures: 0 }).where(eq(accUser.id, userId));
    await tx.delete(accSession).where(eq(accSession.userId, userId));
    const subject = user.clientId ? userSubject(userId, user.clientId) : { type: "user", id: userId };
    await record({ type: "system", id: "access" }, subject, { action: "access.sessions_revoke_password_failures" }, tx);
  });
}
/**
 * Ends every session of a client's users. The composition calls it right
 * after clients.archiveClient; even if it fails, getScope already denies the
 * archived client's users.
 */
export async function revokeClientSessions(scope: Scope, clientId: string): Promise<void> {
  assertAdmin(scope);
  if ((await clientStatus(clientId)) === null) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const users = tx.select({ id: accUser.id }).from(accUser).where(eq(accUser.clientId, clientId));
    await tx.delete(accSession).where(inArray(accSession.userId, users));
    await record(actorOf(scope), { type: "client", id: clientId, clientId }, { action: "access.client_sessions_revoke" }, tx);
  });
}

/**
 * The users of one client, newest first, never the admin. The admin names the
 * client; a client user always gets its own client's users, whatever it passes.
 */
export async function listUsers(scope: Scope, input: ListUsersInput): Promise<Page<ClientUser>> {
  const { clientId: requested, search, cursor, limit } = parseInput(listSchema, input);
  const clientId = scope.kind === "client" ? scope.clientId : requested;
  if (clientId === undefined) throw new InvalidInputError({ clientId: "required" });
  if (!isUuid(clientId)) return { items: [], nextCursor: null, total: 0 };
  const pattern = search ? containsPattern(search) : undefined;
  const filter: SQL | undefined = and(
    eq(accUser.clientId, clientId),
    eq(accUser.role, "user"),
    pattern ? or(ilike(accUser.email, pattern), ilike(accUser.name, pattern)) : undefined,
  );
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: accUser.id,
        email: accUser.email,
        name: accUser.name,
        mustChangePassword: accUser.mustChangePassword,
        disabled: sql<boolean>`${accUser.disabledAt} is not null`,
        createdAt: accUser.createdAt,
        cursorAt: cursorAt(accUser.createdAt),
      })
      .from(accUser)
      .where(and(filter, afterCursor(accUser.createdAt, accUser.id, cursor, clientId, isUuid)))
      .orderBy(desc(accUser.createdAt), desc(accUser.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(accUser).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...user }) => user, clientId);
}
/** Most ids one grouped read may name: the pages of the panel have 100 rows at most. */
const MAX_COUNT_IDS = 200;

const countSchema = z.strictObject({ clientIds: z.array(z.string().max(64)).max(MAX_COUNT_IDS) });

export type CountUsersInput = z.input<typeof countSchema>;

const namesSchema = z.array(z.string().max(64)).max(MAX_COUNT_IDS);

export interface UserName {
  id: string;
  name: string;
  kind: "admin" | "user";
}

/**
 * The names of the users with these ids, in one read for a page of the change log. Admin-only
 * (assertAdmin): it names any user of any client, the admin included. Ids that are not uuids are
 * ignored, and ids of users that no longer exist are absent from the result. At most 200 ids (more is
 * InvalidInputError).
 */
export async function userNames(scope: Scope, ids: readonly string[]): Promise<UserName[]> {
  assertAdmin(scope);
  const named = parseInput(namesSchema, ids).filter(isUuid);
  if (named.length === 0) return [];
  return getDb()
    .select({ id: accUser.id, name: accUser.name, kind: accUser.role })
    .from(accUser)
    .where(inArray(accUser.id, named));
}

/**
 * How many users each named client has (the same users `listUsers` totals: never the admin), in one
 * grouped read for a whole page of clients. A client user only counts its own client, whatever ids it
 * names. A client with none is absent from the result (read it as 0); a malformed id counts nothing,
 * like an unknown one or one the scope cannot see.
 */
export async function countUsers(scope: Scope, input: CountUsersInput): Promise<Record<string, number>> {
  const { clientIds } = parseInput(countSchema, input);
  const named = clientIds.filter(isUuid);
  if (named.length === 0) return {};
  const rows = await getDb()
    .select({ clientId: accUser.clientId, total: count() })
    .from(accUser)
    .where(
      and(
        inArray(accUser.clientId, named),
        eq(accUser.role, "user"),
        scope.kind === "client" ? eq(accUser.clientId, scope.clientId) : undefined,
      ),
    )
    .groupBy(accUser.clientId);
  return Object.fromEntries(rows.flatMap((row) => (row.clientId === null ? [] : [[row.clientId, row.total]])));
}
