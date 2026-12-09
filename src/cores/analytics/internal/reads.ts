import { and, count, desc, eq, gte, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { isUuid, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { anaAnalyses } from "../schema";
import { guarded } from "./errors";
import { RESOLUTIONS, type Flag, type Intent, type Resolution, type Sentiment } from "./rules";

/** Most conversations `conversationAnalyses` answers for: a page of the panel. */
const MAX_IDS = 100;
const TOP_INTENTS = 5;

/** What a reader sees of an analysis: plain text and enums, no model and no run count. Only runs that worked (ANA-D2). */
export interface Analysis {
  conversationId: string;
  botId: string;
  appearanceId: string;
  /** The last message the analysis saw. */
  analyzedUntil: Date;
  analyzedAt: Date;
  summaryEs: string;
  summaryEn: string;
  intent: Intent;
  topics: string[];
  sentiment: Sentiment;
  resolution: Resolution;
  unanswered: string[];
  flag: Flag | null;
}

const columns = {
  conversationId: anaAnalyses.conversationId,
  botId: anaAnalyses.botId,
  appearanceId: anaAnalyses.appearanceId,
  analyzedUntil: anaAnalyses.analyzedUntil,
  analyzedAt: anaAnalyses.analyzedAt,
  summaryEs: anaAnalyses.summaryEs,
  summaryEn: anaAnalyses.summaryEn,
  intent: anaAnalyses.intent,
  topics: anaAnalyses.topics,
  sentiment: anaAnalyses.sentiment,
  resolution: anaAnalyses.resolution,
  unanswered: anaAnalyses.unanswered,
  flag: anaAnalyses.flag,
};

type Row = { [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] | null };

function toAnalysis(row: Row): Analysis {
  // The result CHECK of the table guarantees these on a `done` row, and the reads only take those.
  return { ...row, summaryEs: row.summaryEs ?? "", summaryEn: row.summaryEn ?? "", intent: row.intent ?? "other", sentiment: row.sentiment ?? "neutral", resolution: row.resolution ?? "unclear" } as Analysis;
}

/** A client scope without a usable client sees nothing, as in `conversations`. */
const unusable = (scope: Scope) => scope.kind === "client" && !isUuid(scope.clientId);
const ownedBy = (scope: Scope): SQL | undefined => (scope.kind === "client" ? eq(anaAnalyses.clientId, scope.clientId) : undefined);
const worked = eq(anaAnalyses.status, "done");

const insightsSchema = z.strictObject({ botId: z.string().max(128), from: z.date("invalid"), to: z.date("invalid") });

/** The summary of the analysed conversations of one bot, or of every bot of one client. */
export interface BotInsights {
  /** Conversations with an analysis that worked in the period. */
  analyzed: number;
  resolved: number;
  unresolved: number;
  unclear: number;
  /** Share of resolved among resolved and unresolved, 0 to 100 with one decimal; null when there are none (the unclear ones do not count). */
  resolvedPercent: number | null;
  sentiment: Record<Sentiment, number>;
  /** Negative −1, neutral 0, positive 1, averaged over the analysed ones, to two decimals; null when none. */
  sentimentMean: number | null;
  /** The most common intents, most first (ties by name). */
  topIntents: Array<{ intent: Intent; count: number }>;
  /** Analyses with a flag. */
  flagged: number;
  /** Analyses that name at least one question the bot could not answer. */
  withUnanswered: number;
}

const emptyInsights = (): BotInsights => ({
  analyzed: 0,
  resolved: 0,
  unresolved: 0,
  unclear: 0,
  resolvedPercent: null,
  sentiment: { negative: 0, neutral: 0, positive: 0 },
  sentimentMean: null,
  topIntents: [],
  flagged: 0,
  withUnanswered: 0,
});

/**
 * The summary of a bot's analysed conversations in a period (`from` included, `to` excluded, by the moment each
 * was analysed). The admin reads any bot; a client user only its own client's, and a bot of another client, an
 * unknown one and a malformed id all answer the same empty summary (ANA-D6).
 */
export async function botInsights(scope: Scope, input: { botId: string; from: Date; to: Date }): Promise<BotInsights> {
  if (unusable(scope)) return emptyInsights();
  const { botId, from, to } = parseInput(insightsSchema, input);
  if (!idSchema.safeParse(botId).success) return emptyInsights();
  return summarize(scope, eq(anaAnalyses.botId, botId), from, to);
}

const clientInsightsSchema = z.strictObject({ clientId: z.string().max(128), from: z.date("invalid"), to: z.date("invalid") });

/**
 * The same summary over every bot of one client (ANA-D9). A client user only gets its own client's: another
 * client's id, an unknown one and a malformed one all answer the empty summary.
 */
export async function clientInsights(scope: Scope, input: { clientId: string; from: Date; to: Date }): Promise<BotInsights> {
  if (unusable(scope)) return emptyInsights();
  const { clientId, from, to } = parseInput(clientInsightsSchema, input);
  if (!isUuid(clientId)) return emptyInsights();
  return summarize(scope, eq(anaAnalyses.clientId, clientId), from, to);
}

/** The summary of what `subject` names, within what the scope can see. */
async function summarize(scope: Scope, subject: SQL, from: Date, to: Date): Promise<BotInsights> {
  const where = and(worked, subject, gte(anaAnalyses.analyzedAt, from), lt(anaAnalyses.analyzedAt, to), ownedBy(scope));
  const [[totals], intents] = await guarded(() =>
    Promise.all([
      getDb()
        .select({
          analyzed: count(),
          resolved: sql<number>`(count(*) filter (where ${anaAnalyses.resolution} = 'resolved'))::int`,
          unresolved: sql<number>`(count(*) filter (where ${anaAnalyses.resolution} = 'unresolved'))::int`,
          unclear: sql<number>`(count(*) filter (where ${anaAnalyses.resolution} = 'unclear'))::int`,
          negative: sql<number>`(count(*) filter (where ${anaAnalyses.sentiment} = 'negative'))::int`,
          neutral: sql<number>`(count(*) filter (where ${anaAnalyses.sentiment} = 'neutral'))::int`,
          positive: sql<number>`(count(*) filter (where ${anaAnalyses.sentiment} = 'positive'))::int`,
          flagged: sql<number>`(count(*) filter (where ${anaAnalyses.flag} is not null))::int`,
          withUnanswered: sql<number>`(count(*) filter (where cardinality(${anaAnalyses.unanswered}) > 0))::int`,
        })
        .from(anaAnalyses)
        .where(where),
      getDb()
        .select({ intent: anaAnalyses.intent, total: count() })
        .from(anaAnalyses)
        .where(where)
        .groupBy(anaAnalyses.intent)
        .orderBy(desc(count()), anaAnalyses.intent)
        .limit(TOP_INTENTS),
    ]),
  );
  if (!totals || totals.analyzed === 0) return emptyInsights();
  const judged = totals.resolved + totals.unresolved;
  return {
    analyzed: totals.analyzed,
    resolved: totals.resolved,
    unresolved: totals.unresolved,
    unclear: totals.unclear,
    resolvedPercent: judged === 0 ? null : Math.round((totals.resolved / judged) * 1000) / 10,
    sentiment: { negative: totals.negative, neutral: totals.neutral, positive: totals.positive },
    sentimentMean: Math.round(((totals.positive - totals.negative) / totals.analyzed) * 100) / 100,
    topIntents: intents.flatMap((row) => (row.intent === null ? [] : [{ intent: row.intent, count: row.total }])),
    flagged: totals.flagged,
    withUnanswered: totals.withUnanswered,
  };
}

/**
 * The analyses of up to 100 conversations, for a list and a transcript: only those whose run worked, in any order.
 * What the scope cannot see, what does not exist and a malformed id are all left out the same way.
 */
export async function conversationAnalyses(scope: Scope, ids: readonly string[]): Promise<Analysis[]> {
  const wanted = parseInput(z.array(z.string().max(64), "invalid").max(MAX_IDS, "too_many"), ids).filter(isUuid).map((id) => id.toLowerCase());
  if (unusable(scope) || wanted.length === 0) return [];
  const rows = await guarded(() => getDb().select(columns).from(anaAnalyses).where(and(worked, inArray(anaAnalyses.conversationId, wanted), ownedBy(scope))));
  return rows.map(toAnalysis);
}

const listSchema = z.strictObject({
  botId: z.string().max(128).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
  flagged: z.boolean().optional(),
  from: z.date("invalid"),
  to: z.date("invalid"),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema.default(25),
});

export type ListAnalysesInput = z.input<typeof listSchema>;

/**
 * The analyses of the scope, newest first, for the tabs of unresolved and flagged conversations (`from` included, `to`
 * excluded, by the moment each was analysed). `flagged: true` keeps those with a flag. A cursor belongs to the
 * scope that got it: another one's is invalid. Only runs that worked.
 */
export async function listAnalyses(scope: Scope, input: ListAnalysesInput): Promise<Page<Analysis>> {
  const { botId, resolution, flagged, from, to, cursor, limit } = parseInput(listSchema, input);
  if (unusable(scope) || (botId !== undefined && botId !== "" && !idSchema.safeParse(botId).success)) {
    return { items: [], nextCursor: null, total: 0 };
  }
  const scopeKey = scope.kind === "client" ? scope.clientId : "";
  const filter = and(
    worked,
    ownedBy(scope),
    botId ? eq(anaAnalyses.botId, botId) : undefined,
    resolution ? eq(anaAnalyses.resolution, resolution) : undefined,
    flagged === true ? isNotNull(anaAnalyses.flag) : undefined,
    gte(anaAnalyses.analyzedAt, from),
    lt(anaAnalyses.analyzedAt, to),
  );
  // Outside `guarded`: a cursor that is not this scope's is an InvalidCursorError for the caller, not a failure of the store.
  const after = afterCursor(anaAnalyses.analyzedAt, anaAnalyses.conversationId, cursor, scopeKey, isUuid);
  const [rows, [totalRow]] = await guarded(() =>
    Promise.all([
      getDb()
        .select({ ...columns, cursorAt: cursorAt(anaAnalyses.analyzedAt) })
        .from(anaAnalyses)
        .where(and(filter, after))
        .orderBy(desc(anaAnalyses.analyzedAt), desc(anaAnalyses.conversationId))
        .limit(limit + 1),
      getDb().select({ total: count() }).from(anaAnalyses).where(filter),
    ]),
  );
  return toPage(rows.map((row) => ({ ...row, id: row.conversationId })), limit, totalRow?.total ?? 0, ({ id: _id, cursorAt: _at, ...row }) => toAnalysis(row), scopeKey);
}
