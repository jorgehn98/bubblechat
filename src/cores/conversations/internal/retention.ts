import { eq, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { ownerOf } from "@/cores/bots";
import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { cnvBotSettings, DEFAULT_RETENTION_MONTHS } from "../schema";
import { guarded } from "./errors";

/** Most conversations one purge call deletes: a short transaction that holds few locks (CNV-D13). */
export const MAX_PURGE_BATCH = 500;

/** A purge batch gives up after this long, so a stuck statement cannot hold its row locks for good. */
const PURGE_STATEMENT_TIMEOUT = "60s";

const monthsSchema = z.number("invalid").int("invalid").min(1, "too_small").max(120, "too_large");
const purgeSchema = z.strictObject({ limit: z.number("invalid").int("invalid").min(1, "too_small").max(MAX_PURGE_BATCH, "too_large") });

/** The bot's owner, or NotFoundError: retention is a setting of a bot that exists. */
async function ownerOrThrow(botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner) throw new NotFoundError();
  return owner;
}

/**
 * Sets how many months a bot's conversations are kept, from 1 to 120 (CNV-D7). Admin only. A change is
 * audited with the field name; setting the value the bot already has writes nothing.
 */
export async function setRetention(scope: Scope, botId: string, months: number): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(monthsSchema, months);
  const { clientId } = await ownerOrThrow(botId);
  await guarded(() =>
    getDb().transaction(async (tx) => {
      const changed = await tx
        .insert(cnvBotSettings)
        .values({ botId, clientId, retentionMonths: wanted })
        .onConflictDoUpdate({
          target: cnvBotSettings.botId,
          set: { retentionMonths: wanted, updatedAt: sql`now()` },
          setWhere: ne(cnvBotSettings.retentionMonths, wanted),
        })
        .returning({ botId: cnvBotSettings.botId });
      if (changed.length === 0) return;
      await record(actorOf(scope), { type: "bot", id: botId, clientId }, { action: "conversations.set_retention", fields: ["retentionMonths"] }, tx);
    }),
  );
}

/** The months a bot's conversations are kept: its setting, or 12 when it has none. Admin only. */
export async function retentionFor(scope: Scope, botId: string): Promise<number> {
  assertAdmin(scope);
  await ownerOrThrow(botId);
  const [row] = await guarded(() => getDb().select({ months: cnvBotSettings.retentionMonths }).from(cnvBotSettings).where(eq(cnvBotSettings.botId, botId)));
  return row?.months ?? DEFAULT_RETENTION_MONTHS;
}

/**
 * How many of the bot's conversations the next daily purge could delete if it kept `months`: those whose last
 * message is older than that, by the same dates the purge uses, and those that will be within the next 24 hours. Sessions that never
 * received a message are not counted: the purge deletes them whatever the period (CNV-D13), and the
 * panel never lists them. Admin only.
 */
export async function retentionImpact(scope: Scope, botId: string, months: number): Promise<number> {
  assertAdmin(scope);
  const wanted = parseInput(monthsSchema, months);
  await ownerOrThrow(botId);
  // A day ahead, so what crosses the cutoff before the next daily purge counts too. Both ways of adding the day:
  // subtracting months clamps to the end of a shorter month, so neither alone is the latest cutoff of those 24 hours.
  const cutoff = sql`greatest((now() + interval '1 day') - make_interval(months => ${wanted}::int), now() - make_interval(months => ${wanted}::int) + interval '1 day')`;
  // created_at < cutoff always holds when last_message_at < cutoff; it is there so the (bot_id, created_at) index narrows the rows.
  const rows = await guarded(() =>
    getDb().execute<{ total: number }>(sql`
      select count(*)::int as total from cnv_conversations
      where bot_id = ${botId}
        and created_at < ${cutoff}
        and last_message_at < ${cutoff}`),
  );
  return rows[0]?.total ?? 0;
}

/** What the purge deletes. One fragment for the delete and the count, so the two cannot drift. */
const duePurge = sql`
  cnv_conversations c
  left join cnv_bot_settings s on s.bot_id = c.bot_id
  where coalesce(c.last_message_at, c.created_at) < now() - make_interval(months => coalesce(s.retention_months, ${DEFAULT_RETENTION_MONTHS}::int))
    or (c.last_message_at is null and c.expires_at < now() - interval '1 day')`;

/**
 * One batch of the daily purge (CNV-D13): deletes up to `limit` (500 at most) conversations that are
 * past their own bot's retention, counted from the last message (from the opening when there was none),
 * and the sessions without messages whose token expired more than a day ago. Messages and tool calls go
 * with them by cascade. The dates are computed in the database with `now()`, and rows another
 * transaction holds are skipped, so it neither waits nor races a live conversation. A job channel: it
 * takes no scope and returns a count, never data. Call it again while it returns `limit` rows.
 *
 * With `countOnly` it deletes nothing and returns how many rows are due now, all of them, not a batch.
 */
export function purgeExpired(input: { limit: number }): Promise<{ deleted: number }>;
export function purgeExpired(input: { countOnly: true }): Promise<{ due: number }>;
export async function purgeExpired(input: { limit: number } | { countOnly: true }): Promise<{ deleted: number } | { due: number }> {
  if ("countOnly" in input) {
    const rows = await guarded(() => getDb().execute<{ due: number }>(sql`select count(*)::int as due from ${duePurge}`));
    return { due: rows[0]?.due ?? 0 };
  }
  const batch = parseInput(purgeSchema, input).limit;
  const result = await guarded(() =>
    getDb().transaction(async (tx) => {
      // set_config(..., true) is SET LOCAL with a bound value: it ends with this transaction.
      await tx.execute(sql`select set_config('statement_timeout', ${PURGE_STATEMENT_TIMEOUT}, true)`);
      return tx.execute(sql`
        with picked as (
          select c.id from ${duePurge}
          limit ${batch}
          for update of c skip locked)
        delete from cnv_conversations d using picked p where d.id = p.id`);
    }),
  );
  return { deleted: result.count };
}
