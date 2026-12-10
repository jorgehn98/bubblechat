import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { mdlCalls } from "../schema";

/** What the admin sees of one conversation's model usage, over every purpose. */
export interface ConversationUsage {
  /** Model requests recorded for the conversation, whatever their cost state. */
  calls: number;
  /**
   * The sum of the known costs, in USD credits, as exact decimal text (OpenRouter's
   * estimate, MDL-D4); null when no request has a known cost.
   */
  costUsd: string | null;
  /** False when some request is still pending or unavailable: `costUsd` is then a lower bound. */
  costComplete: boolean;
  inputTokens: number;
  outputTokens: number;
  /** The distinct models that answered (the one requested when none is recorded), sorted. Compared and shown in lowercase: providers spell the same model with different case. */
  models: string[];
}

export const MAX_USAGE_IDS = 100;

// A malformed id cannot match a conversation: it is dropped, not an error.
const idsSchema = z.array(z.unknown(), "invalid").max(MAX_USAGE_IDS, "too_long");
const isId = (id: unknown): boolean => idSchema.safeParse(id).success;

const usageRow = z.object({
  conversationId: z.string(),
  calls: z.number(),
  costUsd: z.string().nullable(),
  costComplete: z.boolean(),
  inputTokens: z.coerce.number(),
  outputTokens: z.coerce.number(),
  models: z.array(z.string()),
});

/**
 * The model usage and cost of up to 100 conversations, for the admin only: a
 * client scope is ForbiddenError and the cost is never read for it (MDL-D8).
 * Conversations without recorded calls are absent from the map.
 */
export async function usageByConversation(scope: Scope, conversationIds: readonly string[]): Promise<Map<string, ConversationUsage>> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, conversationIds).filter(isId) as string[];
  const usage = new Map<string, ConversationUsage>();
  if (ids.length === 0) return usage;

  // The sums run in Postgres as numeric and come back as text: no float arithmetic on money.
  const rows = await getDb()
    .select({
      conversationId: mdlCalls.conversationId,
      calls: sql<number>`count(*)::int`,
      costUsd: sql<string | null>`(sum(${mdlCalls.costUsd}) filter (where ${mdlCalls.costState} = 'known'))::text`,
      costComplete: sql<boolean>`bool_and(${mdlCalls.costState} = 'known')`,
      inputTokens: sql<string>`coalesce(sum(${mdlCalls.inputTokens}), 0)::text`,
      outputTokens: sql<string>`coalesce(sum(${mdlCalls.outputTokens}), 0)::text`,
      models: sql<string[]>`array_agg(distinct lower(coalesce(${mdlCalls.modelUsed}, ${mdlCalls.modelRequested})))`,
    })
    .from(mdlCalls)
    .where(inArray(mdlCalls.conversationId, ids))
    .groupBy(mdlCalls.conversationId);

  for (const row of rows) {
    const { conversationId, models, ...rest } = usageRow.parse(row);
    usage.set(conversationId, { ...rest, models: models.toSorted() });
  }
  return usage;
}

/** Most ids one count may name, as in the other counts of the panel's lists. */
const MAX_TOKEN_IDS = 200;

const tokenSchema = z.strictObject({
  by: z.enum(["client", "bot", "appearance"]),
  since: z.date(),
  until: z.date().optional(),
  ids: z.array(z.string().max(128)).max(MAX_TOKEN_IDS).optional(),
  botId: z.string().max(128).optional(),
  clientId: z.string().max(128).optional(),
});

export interface TokenCount {
  inputTokens: number;
  outputTokens: number;
}

const groupColumn = { client: mdlCalls.clientId, bot: mdlCalls.botId, appearance: mdlCalls.appearanceId } as const;

/**
 * Input and output tokens of every purpose from `since` (included) up to `until` (excluded), per client, bot or
 * appearance, and never a cost: the one usage read a client may make (MDL-D22). A client only counts its own,
 * whatever ids it names. `ids` keeps the named groups, `botId` the calls of that bot and `clientId` those of that
 * client; a group with no call is absent, and a malformed id counts nothing. By appearance without `ids`, the calls
 * that have none (embeddings, and rows older than the column) come under the empty key, which no id can be.
 */
export async function tokenUsage(scope: Scope, input: z.input<typeof tokenSchema>): Promise<Record<string, TokenCount>> {
  const { by, since, until, ids, botId, clientId } = parseInput(tokenSchema, input);
  const named = ids?.filter(isId);
  if (named?.length === 0 || [botId, clientId].some((id) => id !== undefined && !isId(id))) return {};

  const column = groupColumn[by];
  const rows = await getDb()
    .select({
      key: sql<string>`coalesce(${column}, '')`,
      inputTokens: sql<number>`coalesce(sum(${mdlCalls.inputTokens}), 0)`.mapWith(Number),
      outputTokens: sql<number>`coalesce(sum(${mdlCalls.outputTokens}), 0)`.mapWith(Number),
    })
    .from(mdlCalls)
    .where(
      and(
        gte(mdlCalls.at, since),
        until === undefined ? undefined : lt(mdlCalls.at, until),
        scope.kind === "client" ? eq(mdlCalls.clientId, scope.clientId) : undefined,
        clientId === undefined ? undefined : eq(mdlCalls.clientId, clientId),
        named === undefined ? undefined : inArray(column, named),
        botId === undefined ? undefined : eq(mdlCalls.botId, botId),
      ),
    )
    .groupBy(column);
  return Object.fromEntries(rows.map(({ key, ...tokens }) => [key, tokens]));
}
