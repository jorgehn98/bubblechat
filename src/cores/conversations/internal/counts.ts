import { and, asc, count, eq, exists, gte, inArray, isNotNull, lt, sql, sum, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, isUuid, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { cnvConversations, cnvMessages, cnvToolCalls } from "../schema";
import { guarded } from "./errors";

/** Most ids one count may name: the pages of the panel have 100 rows at most. */
const MAX_COUNT_IDS = 200;

const groupedShape = {
  by: z.enum(["client", "bot", "appearance"]),
  since: z.date(),
  until: z.date().optional(),
  ids: z.array(z.string().max(128)).max(MAX_COUNT_IDS).optional(),
  botId: z.string().max(128).optional(),
  clientId: z.string().max(128).optional(),
};

const countSchema = z.strictObject({ ...groupedShape, date: z.enum(["created", "last_message"]).default("last_message") });
const messagesSchema = z.strictObject(groupedShape);
const feedbackSchema = z.strictObject(groupedShape);

export type CountConversationsInput = z.input<typeof countSchema>;
export type CountMessagesInput = z.input<typeof messagesSchema>;
export type CountFeedbackInput = z.input<typeof feedbackSchema>;

const toolUsesSchema = z.strictObject({ botId: z.string().max(128), since: z.date(), until: z.date() });

/** The calls of one tool that worked: how many, how many of them reported the minutes they saved, and those minutes. */
export interface ToolUse {
  name: string;
  uses: number;
  reported: number;
  minutes: number;
}

const groupColumn = {
  client: cnvConversations.clientId,
  bot: cnvConversations.botId,
  appearance: cnvConversations.appearanceId,
} as const;

/**
 * The conditions on the conversation that both counts share, or null when nothing can match: a client
 * scope without a usable client, `ids` with nothing valid, or a malformed `botId` or `clientId`.
 */
function conversationFilter(scope: Scope, { by, ids, botId, clientId }: z.output<typeof messagesSchema>): { where: SQL | undefined } | null {
  if (scope.kind === "client" && !isUuid(scope.clientId)) return null;
  const valid = (id: string) => (by === "client" ? isUuid(id) : idSchema.safeParse(id).success);
  const named = ids?.filter(valid);
  if (named?.length === 0 || (botId !== undefined && !idSchema.safeParse(botId).success) || (clientId !== undefined && !isUuid(clientId))) return null;
  return {
    where: and(
      // Conversations of the panel's «Probar» view are the operator's, not visitors' (CNV-D18).
      eq(cnvConversations.test, false),
      scope.kind === "client" ? eq(cnvConversations.clientId, scope.clientId) : undefined,
      clientId === undefined ? undefined : eq(cnvConversations.clientId, clientId),
      named === undefined ? undefined : inArray(groupColumn[by], named),
      botId === undefined ? undefined : eq(cnvConversations.botId, botId),
    ),
  };
}

const byKey = (rows: ReadonlyArray<{ key: string; total: number }>) => Object.fromEntries(rows.map((row) => [row.key, row.total]));

/**
 * How many conversations had their `date` from `since` (included) up to `until` (excluded), per client, bot
 * or appearance: one grouped read for a whole page of a list. `date` is the last message by default; with
 * `"created"` it is the creation, and only conversations with a visitor message count (CNV-D17).
 * The scope applies as in `listConversations`: a client user only counts its own client's, whatever
 * ids it names. `ids` keeps the named groups, `botId` the conversations of that bot and `clientId` those of
 * that client. A group with none is absent from the result (read it as 0). A malformed id counts nothing, like
 * a missing one, so that an id the scope cannot see is answered like an unknown one. Test conversations of the
 * panel never count (CNV-D18).
 */
export async function countConversations(scope: Scope, input: CountConversationsInput): Promise<Record<string, number>> {
  const parsed = parseInput(countSchema, input);
  const filter = conversationFilter(scope, parsed);
  if (!filter) return {};
  const { by, since, until, date } = parsed;
  const at = date === "created" ? cnvConversations.createdAt : cnvConversations.lastMessageAt;
  const hasVisitorMessage = exists(
    getDb()
      .select({ one: sql`1` })
      .from(cnvMessages)
      .where(and(eq(cnvMessages.conversationId, cnvConversations.id), eq(cnvMessages.role, "user"))),
  );
  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: count() })
      .from(cnvConversations)
      .where(
        and(
          // A session that never wrote: by last message its null date is never at or after `since`; by creation
          // the semi-join below leaves it out.
          gte(at, since),
          until === undefined ? undefined : lt(at, until),
          filter.where,
          date === "created" ? hasVisitorMessage : undefined,
        ),
      )
      .groupBy(column),
  );
  return byKey(rows);
}

/**
 * How many visitor and assistant messages (the only roles stored) were written from `since` (included) up to
 * `until` (excluded), whenever their conversation was created, grouped by the client, bot or appearance of that
 * conversation. Scope, `ids`, `botId`, `clientId`, malformed ids, absent groups and test conversations as in `countConversations`.
 */
export async function countMessages(scope: Scope, input: CountMessagesInput): Promise<Record<string, number>> {
  const parsed = parseInput(messagesSchema, input);
  const filter = conversationFilter(scope, parsed);
  if (!filter) return {};
  const { by, since, until } = parsed;
  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: count() })
      .from(cnvMessages)
      .innerJoin(cnvConversations, eq(cnvConversations.id, cnvMessages.conversationId))
      .where(and(gte(cnvMessages.at, since), until === undefined ? undefined : lt(cnvMessages.at, until), filter.where))
      .groupBy(column),
  );
  return byKey(rows);
}

/** Counts of visitor ratings of assistant answers, by their `feedback_at`, grouped by the conversation's client, bot or appearance. */
export interface FeedbackCount {
  positive: number;
  negative: number;
}

/**
 * Counts the current ratings of assistant answers whose `feedback_at` is in `[since, until)` (or from `since` on),
 * grouped by the client, bot or appearance of their conversation. Scope, `ids`, `botId`, `clientId`, malformed
 * ids, absent groups and test conversations as in `countMessages`. A group with only positive ratings has
 * `negative: 0`, and a group with none is absent. Changing or removing a rating moves or removes the count.
 */
export async function countFeedback(scope: Scope, input: CountFeedbackInput): Promise<Record<string, FeedbackCount>> {
  const parsed = parseInput(feedbackSchema, input);
  const filter = conversationFilter(scope, parsed);
  if (!filter) return {};
  const { by, since, until } = parsed;
  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, feedback: cnvMessages.feedback, total: count() })
      .from(cnvMessages)
      .innerJoin(cnvConversations, eq(cnvConversations.id, cnvMessages.conversationId))
      .where(
        and(
          isNotNull(cnvMessages.feedback),
          isNotNull(cnvMessages.feedbackAt),
          gte(cnvMessages.feedbackAt, since),
          until === undefined ? undefined : lt(cnvMessages.feedbackAt, until),
          filter.where,
        ),
      )
      .groupBy(column, cnvMessages.feedback),
  );
  const groups: Record<string, FeedbackCount> = {};
  for (const row of rows) {
    if (row.feedback !== "positive" && row.feedback !== "negative") continue;
    const group = (groups[row.key] ??= { positive: 0, negative: 0 });
    group[row.feedback] = row.total;
  }
  return groups;
}

/**
 * The minutes of work that the tool calls made from `since` (included) up to `until` (excluded) reported as saved
 * (CNV-D19), grouped by the client, bot or appearance of their conversation. Scope, `ids`, `botId`, `clientId`,
 * malformed ids and test conversations as in `countMessages`. A group where no call reported any is absent.
 */
export async function minutesSavedByTools(scope: Scope, input: CountMessagesInput): Promise<Record<string, number>> {
  const parsed = parseInput(messagesSchema, input);
  const filter = conversationFilter(scope, parsed);
  if (!filter) return {};
  const { by, since, until } = parsed;
  const column = groupColumn[by];
  const rows = await guarded(() =>
    getDb()
      .select({ key: column, total: sum(cnvToolCalls.timeSavedMinutes).mapWith(Number) })
      .from(cnvToolCalls)
      .innerJoin(cnvConversations, eq(cnvConversations.id, cnvToolCalls.conversationId))
      .where(and(isNotNull(cnvToolCalls.timeSavedMinutes), gte(cnvToolCalls.at, since), until === undefined ? undefined : lt(cnvToolCalls.at, until), filter.where))
      .groupBy(column),
  );
  return byKey(rows);
}

/**
 * The tools of one bot by the calls that worked from `since` (included) up to `until` (excluded), in name order:
 * the built-ins and the MCP tools too, which never report minutes. Test conversations are left out. A malformed
 * or unknown bot has none. Admin only: a client user never sees the names of the tools (CNV-D10).
 */
export async function toolUses(scope: Scope, input: z.input<typeof toolUsesSchema>): Promise<ToolUse[]> {
  assertAdmin(scope);
  const { botId, since, until } = parseInput(toolUsesSchema, input);
  if (!idSchema.safeParse(botId).success) return [];
  return guarded(() =>
    getDb()
      .select({
        name: cnvToolCalls.name,
        uses: count(),
        reported: count(cnvToolCalls.timeSavedMinutes),
        minutes: sql`coalesce(sum(${cnvToolCalls.timeSavedMinutes}), 0)`.mapWith(Number),
      })
      .from(cnvToolCalls)
      .innerJoin(cnvConversations, eq(cnvConversations.id, cnvToolCalls.conversationId))
      .where(and(eq(cnvConversations.botId, botId), eq(cnvConversations.test, false), eq(cnvToolCalls.status, "ok"), gte(cnvToolCalls.at, since), lt(cnvToolCalls.at, until)))
      .groupBy(cnvToolCalls.name)
      .orderBy(asc(cnvToolCalls.name)),
  );
}
