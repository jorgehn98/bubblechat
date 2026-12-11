import { and, count, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { isUuid, parseInput, type Scope } from "@/platform/domain";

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
 * How many leads were created from `since` (included) up to `until` (excluded), per client, bot or appearance.
 * A client user only counts its own client's, whatever ids it names. `ids` keeps the named groups, `botId` the
 * leads of that bot and `clientId` those of that client. A group with none is absent (read it as 0), and a
 * malformed id counts nothing, like an unknown one or one the scope cannot see (LED-D21).
 */
export async function countLeads(scope: Scope, input: CountLeadsInput): Promise<Record<string, number>> {
  const { by, since, until, ids, botId, clientId } = parseInput(countSchema, input);
  // Every id of this table is a uuid: anything else would be an error of Postgres, not an empty answer.
  const named = ids?.filter(isUuid);
  if ((scope.kind === "client" && !isUuid(scope.clientId)) || named?.length === 0) return {};
  if ([botId, clientId].some((id) => id !== undefined && !isUuid(id))) return {};

  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: count() })
      .from(ledLeads)
      .where(
        and(
          // A contact left in the panel's «Probar» view is the operator's own test (LED-D22).
          eq(ledLeads.test, false),
          gte(ledLeads.createdAt, since),
          until === undefined ? undefined : lt(ledLeads.createdAt, until),
          scope.kind === "client" ? eq(ledLeads.clientId, scope.clientId) : undefined,
          clientId === undefined ? undefined : eq(ledLeads.clientId, clientId),
          named === undefined ? undefined : inArray(column, named),
          botId === undefined ? undefined : eq(ledLeads.botId, botId),
        ),
      )
      .groupBy(column),
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.total]));
}
