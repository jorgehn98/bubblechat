import { and, count, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { isUuid, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { cnvConversations } from "../schema";
import { guarded } from "./errors";

/** Most ids one count may name: the pages of the panel have 100 rows at most. */
const MAX_COUNT_IDS = 200;

const countSchema = z.strictObject({
  by: z.enum(["client", "bot", "appearance"]),
  since: z.date(),
  ids: z.array(z.string().max(128)).max(MAX_COUNT_IDS).optional(),
  botId: z.string().max(128).optional(),
});

export type CountConversationsInput = z.input<typeof countSchema>;

const groupColumn = {
  client: cnvConversations.clientId,
  bot: cnvConversations.botId,
  appearance: cnvConversations.appearanceId,
} as const;

/**
 * How many conversations had a message at or after `since`, per client, bot or appearance: one
 * grouped read of `cnv_conversations` for a whole page of a list, without touching the messages.
 * The scope applies as in `listConversations`: a client user only counts its own client's, whatever
 * ids it names. `ids` keeps the named groups and `botId` only the conversations of that bot. A group
 * with none is absent from the result (read it as 0). A malformed id counts nothing, like a missing
 * one, so that an id the scope cannot see is answered like an unknown one.
 */
export async function countConversations(scope: Scope, input: CountConversationsInput): Promise<Record<string, number>> {
  if (scope.kind === "client" && !isUuid(scope.clientId)) return {};
  const { by, since, ids, botId } = parseInput(countSchema, input);
  const valid = (id: string) => (by === "client" ? isUuid(id) : idSchema.safeParse(id).success);
  const named = ids?.filter(valid);
  if (named?.length === 0 || (botId !== undefined && !idSchema.safeParse(botId).success)) return {};

  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: count() })
      .from(cnvConversations)
      .where(
        and(
          // A null last_message_at (a session that never wrote) is never at or after `since`.
          gte(cnvConversations.lastMessageAt, since),
          scope.kind === "client" ? eq(cnvConversations.clientId, scope.clientId) : undefined,
          named === undefined ? undefined : inArray(column, named),
          botId === undefined ? undefined : eq(cnvConversations.botId, botId),
        ),
      )
      .groupBy(column),
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.total]));
}