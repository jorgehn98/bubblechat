import { and, count, eq, gt, gte, inArray, isNotNull, lt, sql, sum, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, isUuid, parseInput, type Scope } from "@/platform/domain";

import { ledLeads } from "../schema";
import { guarded } from "./errors";

/** Most ids one count may name, as in `conversations.countConversations`. */
const MAX_COUNT_IDS = 200;

const countSchema = z.strictObject({
  by: z.enum(["client", "bot", "appearance"]),
  since: z.date(),
  until: z.date().optional(),
  ids: z.array(z.string().max(128)).max(MAX_COUNT_IDS).optional(),
  botId: z.string().max(128).optional(),
  clientId: z.string().max(128).optional(),
});

export type CountLeadsInput = z.input<typeof countSchema>;

const groupColumn = { client: ledLeads.clientId, bot: ledLeads.botId, appearance: ledLeads.appearanceId } as const;

/**
 * The conditions both grouped reads share, or null when nothing can match: a client scope without a usable client,
 * `ids` with nothing valid, or a malformed `botId` or `clientId`. Every id of this table is a uuid: anything else
 * would be an error of Postgres, not an empty answer.
 */
function leadFilter(scope: Scope, { by, since, until, ids, botId, clientId }: z.output<typeof countSchema>): { where: SQL | undefined } | null {
  const named = ids?.filter(isUuid);
  if ((scope.kind === "client" && !isUuid(scope.clientId)) || named?.length === 0) return null;
  if ([botId, clientId].some((id) => id !== undefined && !isUuid(id))) return null;
  return {
    where: and(
      // A contact left in the panel's «Probar» view is the operator's own test (LED-D22).
      eq(ledLeads.test, false),
      gte(ledLeads.createdAt, since),
      until === undefined ? undefined : lt(ledLeads.createdAt, until),
      scope.kind === "client" ? eq(ledLeads.clientId, scope.clientId) : undefined,
      clientId === undefined ? undefined : eq(ledLeads.clientId, clientId),
      named === undefined ? undefined : inArray(groupColumn[by], named),
      botId === undefined ? undefined : eq(ledLeads.botId, botId),
    ),
  };
}

/**
 * How many leads were created from `since` (included) up to `until` (excluded), per client, bot or appearance.
 * A client user only counts its own client's, whatever ids it names. `ids` keeps the named groups, `botId` the
 * leads of that bot and `clientId` those of that client. A group with none is absent (read it as 0), and a
 * malformed id counts nothing, like an unknown one or one the scope cannot see (LED-D21).
 */
export async function countLeads(scope: Scope, input: CountLeadsInput): Promise<Record<string, number>> {
  const parsed = parseInput(countSchema, input);
  const filter = leadFilter(scope, parsed);
  if (!filter) return {};
  const column = groupColumn[parsed.by];
  const rows = await guarded(() => getDb().select({ key: column, total: count() }).from(ledLeads).where(filter.where).groupBy(column));
  return Object.fromEntries(rows.map((row) => [row.key, row.total]));
}

/**
 * The minutes of work that the webhook reported as saved by the leads `countLeads` would count (LED-D23): each lead
 * once, in the month it was created. A group where none reported any is absent.
 */
export async function minutesSavedByContacts(scope: Scope, input: CountLeadsInput): Promise<Record<string, number>> {
  const parsed = parseInput(countSchema, input);
  const filter = leadFilter(scope, parsed);
  if (!filter) return {};
  const column = groupColumn[parsed.by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: sum(ledLeads.timeSavedMinutes).mapWith(Number) })
      .from(ledLeads)
      .where(and(filter.where, isNotNull(ledLeads.timeSavedMinutes)))
      .groupBy(column),
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.total]));
}

/** The leads of a bot that its webhook accepted: how many, how many of them have reported minutes, and those minutes. */
export interface DeliveredContacts {
  uses: number;
  reported: number;
  minutes: number;
}

/**
 * The contacts of one bot created from `since` (included) up to `until` (excluded) that its webhook has accepted at
 * least once, whatever became of a later correction. Test contacts are left out; a malformed or unknown bot has
 * none. Admin only.
 */
export async function deliveredContacts(scope: Scope, input: { botId: string; since: Date; until: Date }): Promise<DeliveredContacts> {
  assertAdmin(scope);
  const filter = leadFilter(scope, parseInput(countSchema, { by: "bot", ...input }));
  const [row] = filter
    ? await guarded(() =>
        getDb()
          .select({
            uses: count(),
            reported: count(ledLeads.timeSavedMinutes),
            minutes: sql`coalesce(sum(${ledLeads.timeSavedMinutes}), 0)`.mapWith(Number),
          })
          .from(ledLeads)
          .where(and(filter.where, gt(ledLeads.deliveredRevision, 0))),
      )
    : [];
  return row ?? { uses: 0, reported: 0, minutes: 0 };
}
