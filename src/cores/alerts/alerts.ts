import { createHash } from "node:crypto";

import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { ownerOf } from "@/cores/bots";
import { clientStatus } from "@/cores/clients";
import { record as audit } from "@/platform/audit";
import { getDb, safeErrorCode } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, isUuid, NotFoundError, parseInput, uuidListSchema, type Scope } from "@/platform/domain";
import { record as recordEvent, type EventLevel } from "@/platform/events";

import { alertBodySchema } from "./internal/body";
import { createAlertLimiter } from "./internal/limit";
import { endpointOf, noteReception } from "./keys";
import { alrAlerts } from "./schema";

export type IngestResult =
  | { kind: "accepted"; id: string }
  | { kind: "unauthorized" }
  | { kind: "invalid"; fields: Record<string, string> }
  | { kind: "bot_not_found" }
  | { kind: "limited"; retryAfterSeconds: number };

export interface Alert {
  id: string;
  clientId: string;
  botId: string | null;
  level: EventLevel;
  source: string;
  title: string;
  detail: string | null;
  url: string | null;
  declaredAt: Date | null;
  receivedAt: Date;
  lastReceivedAt: Date;
  occurrences: number;
}

let limiter = createAlertLimiter();

/** Test only: drops every counter of the alerts limit. */
export function resetAlertLimits(): void {
  limiter = createAlertLimiter();
}

const fingerprintOf = (parts: Array<string | null>) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/**
 * Stores an alert sent with a client's key (ALR-D3). It takes no Scope: the key is the credential, and a missing,
 * malformed, unknown or revoked key, or one of an archived client, all get the same `unauthorized`. Then the key's
 * limit, the body and its bot. An alert equal to one of the same hour (client, bot, level, source and title) adds
 * to that one; only the alert that opens a group records `alerts.received`, in the same transaction. Nothing of
 * the key or the body reaches a log or an event.
 */
export async function ingestAlert({ key, body }: { key: string; body: unknown }): Promise<IngestResult> {
  const endpoint = await endpointOf(key);
  if (!endpoint || (await clientStatus(endpoint.clientId)) !== "active") return { kind: "unauthorized" };
  const { clientId } = endpoint;

  const refused = limiter.take(endpoint.id);
  if (refused) {
    if (refused.first) await recordEvent({ level: "warn", code: "alerts.rate_limited", clientId, subjectType: "alert_key", subjectId: endpoint.id });
    return { kind: "limited", retryAfterSeconds: refused.retryAfterSeconds };
  }

  let alert;
  try {
    alert = parseInput(alertBodySchema, body);
  } catch (error) {
    if (error instanceof InvalidInputError) return { kind: "invalid", fields: error.fields };
    throw error;
  }
  const botId = alert.botId?.toLowerCase() ?? null;
  if (botId !== null && (await ownerOf(botId))?.clientId !== clientId) return { kind: "bot_not_found" };

  const latest = { detail: alert.detail ?? null, url: alert.url ?? null, declaredAt: alert.at ?? null };
  const id = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(alrAlerts)
      .values({
        clientId,
        botId,
        level: alert.level,
        source: alert.source,
        title: alert.title,
        ...latest,
        fingerprint: fingerprintOf([clientId, botId, alert.level, alert.source, alert.title]),
      })
      .onConflictDoUpdate({
        target: [alrAlerts.fingerprint, alrAlerts.hour],
        set: { ...latest, occurrences: sql`${alrAlerts.occurrences} + 1`, lastReceivedAt: sql`now()` },
      })
      .returning({ id: alrAlerts.id, occurrences: alrAlerts.occurrences });
    if (!row) throw new Error("upsert returned no row");
    // Only the insert that opened the group: an update has already counted at least two.
    if (row.occurrences === 1) {
      const recorded = await recordEvent(
        { level: alert.level, code: "alerts.received", clientId, subjectType: "alert", subjectId: row.id, ...(botId ? { data: { botId } } : {}) },
        tx,
      );
      // `record` is best effort; here a group without its event would never reach Activity or the count of
      // errors, so the whole alert rolls back and the sender gets a 500 it can retry.
      if (!recorded) throw new Error("alert event not recorded");
    }
    return row.id;
  });
  // The alert is stored: a failure here must not answer an error, or the sender would retry and count it twice.
  try {
    await noteReception(endpoint.id);
  } catch (error) {
    console.error(`Could not note an alert reception: ${safeErrorCode(error)}`);
  }
  return { kind: "accepted", id };
}

const alertColumns = {
  id: alrAlerts.id,
  clientId: alrAlerts.clientId,
  botId: alrAlerts.botId,
  level: alrAlerts.level,
  source: alrAlerts.source,
  title: alrAlerts.title,
  detail: alrAlerts.detail,
  url: alrAlerts.url,
  declaredAt: alrAlerts.declaredAt,
  receivedAt: alrAlerts.receivedAt,
  lastReceivedAt: alrAlerts.lastReceivedAt,
  occurrences: alrAlerts.occurrences,
};

/** One alert with all it says, for the admin only; null if it does not exist (deleted or purged). */
export async function getAlert(scope: Scope, id: string): Promise<Alert | null> {
  assertAdmin(scope);
  if (!isUuid(id)) return null;
  const [row] = await getDb().select(alertColumns).from(alrAlerts).where(eq(alrAlerts.id, id));
  return row ?? null;
}

/** Most ids one read may name: the pages of the panel have 100 rows at most. */
const MAX_SUMMARY_IDS = 200;
const summaryIdsSchema = uuidListSchema(MAX_SUMMARY_IDS);

/**
 * The source and title of each alert of a list, for the rows of Activity, by id; one that no longer exists is
 * absent. Admin only.
 */
export async function alertSummaries(scope: Scope, ids: readonly string[]): Promise<Record<string, { source: string; title: string }>> {
  assertAdmin(scope);
  const wanted = parseInput(summaryIdsSchema, ids);
  if (wanted.length === 0) return {};
  const rows = await getDb()
    .select({ id: alrAlerts.id, source: alrAlerts.source, title: alrAlerts.title })
    .from(alrAlerts)
    .where(inArray(alrAlerts.id, wanted));
  return Object.fromEntries(rows.map(({ id, source, title }) => [id, { source, title }]));
}

/** Deletes one alert; its event stays and shows the alert as deleted. NotFoundError if it does not exist. */
export async function deleteAlert(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  if (!isUuid(id)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [row] = await tx.delete(alrAlerts).where(eq(alrAlerts.id, id)).returning({ clientId: alrAlerts.clientId });
    if (!row) throw new NotFoundError();
    await audit(actorOf(scope), { type: "alert", id, clientId: row.clientId }, { action: "alerts.delete" }, tx);
  });
}

/** Days an alert is kept from its reception (ALR-D7). */
const RETENTION_DAYS = 90;
const MAX_PURGE_BATCH = 500;
/** A purge batch gives up after this long, so a stuck statement cannot hold its row locks for good (PRV-D2). */
const PURGE_STATEMENT_TIMEOUT = "60s";
const purgeSchema = z.strictObject({ limit: z.number("invalid").int("invalid").min(1, "too_small").max(MAX_PURGE_BATCH, "too_large") });
const due = sql`${alrAlerts.receivedAt} < now() - make_interval(days => ${RETENTION_DAYS}::int)`;

/**
 * One batch of the daily purge: deletes up to `limit` (500 at most) alerts received more than 90 days ago,
 * skipping rows another transaction holds. A job channel for `privacy`: no scope, a count back. Call it again
 * while it returns `limit` rows. With `countOnly` it deletes nothing and returns how many are due now.
 */
export function purgeExpired(input: { limit: number }): Promise<{ deleted: number }>;
export function purgeExpired(input: { countOnly: true }): Promise<{ due: number }>;
export async function purgeExpired(input: { limit: number } | { countOnly: true }): Promise<{ deleted: number } | { due: number }> {
  if ("countOnly" in input) {
    const [row] = await getDb().select({ due: sql<number>`count(*)::int` }).from(alrAlerts).where(due);
    return { due: row?.due ?? 0 };
  }
  const { limit } = parseInput(purgeSchema, input);
  const result = await getDb().transaction(async (tx) => {
    // set_config(..., true) is SET LOCAL with a bound value: it ends with this transaction.
    await tx.execute(sql`select set_config('statement_timeout', ${PURGE_STATEMENT_TIMEOUT}, true)`);
    return tx.execute(sql`
      with picked as (select id from ${alrAlerts} where ${due} limit ${limit} for update skip locked)
      delete from ${alrAlerts} d using picked p where d.id = p.id`);
  });
  return { deleted: result.count };
}