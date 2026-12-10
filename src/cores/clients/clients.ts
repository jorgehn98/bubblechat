import { and, count, desc, eq, gte, ilike, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { containsPattern, getDb, isUniqueViolation, type Executor } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { actorOf, assertAdmin, ConflictError, InvalidInputError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { cliClients } from "./schema";

export type ClientStatus = "active" | "archived";

export interface Client {
  id: string;
  name: string;
  status: ClientStatus;
  createdAt: Date;
  archivedAt: Date | null;
}

const NAME_KEY = "cli_clients_name_key";

const nameSchema = z.string().trim().min(1, "required").max(120, "too_long");
const clientInputSchema = z.strictObject({ name: nameSchema });

const listSchema = z.strictObject({
  search: z.string().trim().max(120, "too_long").optional(),
  status: z.enum(["active", "archived", "all"]).default("all"),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListClientsInput = z.input<typeof listSchema>;

const columns = {
  id: cliClients.id,
  name: cliClients.name,
  status: cliClients.status,
  createdAt: cliClients.createdAt,
  archivedAt: cliClients.archivedAt,
};

const subject = (id: string) => ({ type: "client", id, clientId: id });

/** Runs a command on one client, locked; a malformed or unknown id is NotFoundError. */
async function withClient<T>(id: string, run: (tx: Executor, client: Client) => Promise<T>): Promise<T> {
  if (!isUuid(id)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    const [client] = await tx.select(columns).from(cliClients).where(eq(cliClients.id, id)).for("update");
    if (!client) throw new NotFoundError();
    return run(tx, client);
  });
}

async function nameTaken<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isUniqueViolation(error, NAME_KEY)) throw new ConflictError("name_taken");
    throw error;
  }
}

export async function createClient(scope: Scope, input: { name: string }): Promise<{ id: string }> {
  assertAdmin(scope);
  const { name } = parseInput(clientInputSchema, input);
  return nameTaken(() =>
    getDb().transaction(async (tx) => {
      const [created] = await tx.insert(cliClients).values({ name }).returning({ id: cliClients.id });
      if (!created) throw new Error("insert returned no row");
      await record(actorOf(scope), subject(created.id), { action: "client.create", fields: ["name"] }, tx);
      return { id: created.id };
    }),
  );
}

/** Names are unique without regard to case: a duplicate is ConflictError("name_taken"). */
export async function renameClient(scope: Scope, id: string, input: { name: string }): Promise<void> {
  assertAdmin(scope);
  const { name } = parseInput(clientInputSchema, input);
  await nameTaken(() =>
    withClient(id, async (tx, client) => {
      if (client.name === name) return;
      await tx.update(cliClients).set({ name, updatedAt: sql`now()` }).where(eq(cliClients.id, id));
      await record(actorOf(scope), subject(id), { action: "client.rename", fields: ["name"] }, tx);
    }),
  );
}

/**
 * Archives a client: from the next request on, access denies its users. The
 * composition calls access.revokeClientSessions right after this command.
 * Archiving an archived client changes nothing and records nothing.
 */
export async function archiveClient(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  await setStatus(scope, id, "archived");
}

/** The composition calls access.revokeClientSessions right after, so no session opened while archived revives. */
export async function restoreClient(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  await setStatus(scope, id, "active");
}

async function setStatus(scope: Scope, id: string, status: ClientStatus): Promise<void> {
  await withClient(id, async (tx, client) => {
    if (client.status === status) return;
    await tx
      .update(cliClients)
      .set({ status, archivedAt: status === "archived" ? sql`now()` : null, updatedAt: sql`now()` })
      .where(eq(cliClients.id, id));
    await record(actorOf(scope), subject(id), { action: status === "archived" ? "client.archive" : "client.restore", fields: ["status"] }, tx);
  });
}

/** All clients, newest first, for the admin. */
export async function listClients(scope: Scope, input: ListClientsInput): Promise<Page<Client>> {
  assertAdmin(scope);
  const { search, status, cursor, limit } = parseInput(listSchema, input);
  const filter = and(
    status === "all" ? undefined : eq(cliClients.status, status),
    search ? ilike(cliClients.name, containsPattern(search)) : undefined,
  );
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ ...columns, cursorAt: cursorAt(cliClients.createdAt) })
      .from(cliClients)
      .where(and(filter, afterCursor(cliClients.createdAt, cliClients.id, cursor, undefined, isUuid)))
      .orderBy(desc(cliClients.createdAt), desc(cliClients.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(cliClients).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...client }) => client);
}

/** One client: the admin sees any, a client user only its own; anything else is null, like a missing id. */
export async function getClient(scope: Scope, id: string): Promise<Client | null> {
  if (!isUuid(id) || (scope.kind === "client" && scope.clientId !== id)) return null;
  const [client] = await getDb().select(columns).from(cliClients).where(eq(cliClients.id, id));
  return client ?? null;
}

/** The status of a client for other cores (access, publication), or null if it does not exist. */
export async function clientStatus(clientId: string): Promise<ClientStatus | null> {
  if (!isUuid(clientId)) return null;
  const [client] = await getDb().select({ status: cliClients.status }).from(cliClients).where(eq(cliClients.id, clientId));
  return client?.status ?? null;
}
const billingMonthSchema = z.strictObject({
  month: z.string("invalid").regex(/^\d{4}-\d{2}-01$/, "invalid"),
});

/**
 * The ids of the clients to close the books for in a UTC month (`YYYY-MM-01`), sorted: created before the end
 * of the month and either active now or archived on or after the first instant of the month, so a client
 * archived mid-month is still billed for it. No scope, for `billing`'s close job, which has none and must
 * not fabricate one; it returns ids only.
 */
export async function clientIdsForBilling(input: z.input<typeof billingMonthSchema>): Promise<string[]> {
  const { month } = parseInput(billingMonthSchema, input);
  const start = new Date(`${month}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== month) throw new InvalidInputError({ month: "invalid" });
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const rows = await getDb()
    .select({ id: cliClients.id })
    .from(cliClients)
    .where(and(lt(cliClients.createdAt, end), or(eq(cliClients.status, "active"), gte(cliClients.archivedAt, start))))
    .orderBy(cliClients.id);
  return rows.map((row) => row.id);
}

/** Most ids one grouped read may name: the pages of the panel have 100 rows at most. */
const MAX_GET_IDS = 200;

const getManySchema = z.strictObject({ ids: z.array(z.string().max(64)).max(MAX_GET_IDS) });

/**
 * The clients named, by id, in one read for a whole page of rows: the same as `getClient` for each. A
 * client user only gets its own; a malformed or unknown id, or one the scope cannot see, is absent.
 */
export async function getClients(scope: Scope, input: z.input<typeof getManySchema>): Promise<Record<string, Client>> {
  const named = parseInput(getManySchema, input).ids.filter(isUuid);
  if (named.length === 0) return {};
  const rows = await getDb()
    .select(columns)
    .from(cliClients)
    .where(and(inArray(cliClients.id, named), scope.kind === "client" ? eq(cliClients.id, scope.clientId) : undefined));
  return Object.fromEntries(rows.map((client) => [client.id, client]));
}
