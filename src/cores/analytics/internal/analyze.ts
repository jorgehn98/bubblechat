import { desc, gte, sql } from "drizzle-orm";
import type { ZodType } from "zod";

import { agentConfig } from "@/cores/bots";
import { analysisInput, existingIds, idleForAnalysis, type IdleConversation } from "@/cores/conversations";
import { checkBudget, MissingApiKeyError, ModelCallError } from "@/cores/models";
import { getDb, safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

import { anaAnalyses } from "../schema";
import { guarded } from "./errors";
import { SYSTEM_PROMPT, transcriptPrompt } from "./prompt";
import { ANALYTICS_LIMITS, analysisSchema, type AnalysisObject } from "./rules";
import { readSettings } from "./settings";

export const analyzeIdleJob = {
  name: "analytics.analyze-idle",
  // Every 5 minutes. No retries: the next pass takes up what is left. A pass that runs longer than the tick keeps
  // the one in progress alone (`running`); the plan keeps a single replica (core.md, §8).
  options: { cron: "*/5 * * * *", retryLimit: 0, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** The call to `models.generateObject`, as the analysis needs it. Tests pass a fake. */
export interface GenerateObjectInput {
  clientId: string;
  botId: string;
  conversationId: string;
  appearanceId: string;
  purpose: "analytics";
  model: string;
  schema: ZodType;
  system: string;
  prompt: string;
  privacy: { dataCollection: "deny"; zdr: boolean };
  maxOutputTokens: number;
  abortSignal: AbortSignal;
}

export interface Deps {
  generateObject: (input: GenerateObjectInput) => Promise<{ turnId: string; object: unknown }>;
  /** Longest one analysis may take. */
  timeoutMs: number;
  /** Time after which the pass starts no more analyses; the ones running finish. */
  passBudgetMs: number;
  now: () => Date;
}

const generateObject: Deps["generateObject"] = () => Promise.reject(new Error("generateObject is not merged yet"));
const defaultDeps = (): Deps => ({ generateObject, timeoutMs: 120_000, passBudgetMs: 20 * 60 * 1000, now: () => new Date() });

export interface PassResult {
  /** Analyses that were saved as `done`. */
  done: number;
  /** Runs saved as `failed`. */
  failed: number;
  /** Conversations left for a later pass, with no run counted: budget denied, no key, the bot or the conversation gone. */
  skipped: number;
}

/** Day margin on the list of what is analysed: a conversation lasts 24 hours at most (a session token does), so its first analysis cannot be older than that. */
const ANALYZED_MARGIN_MS = 2 * 24 * 3600 * 1000;
/** Most entries of what is analysed one call to `idleForAnalysis` may carry, and the ids a pass may skip. */
const MAX_ANALYZED_ENTRIES = 10_000;
const MAX_SKIPPED = 400;
/** Pages of candidates a pass may read: a bot at its cap must not hide the rest behind it. */
const MAX_PAGES = 8;

let running = false;

/** A code that fits the table's pattern and the event's id pattern. */
function codeOf(error: unknown): string {
  const code = (error instanceof ModelCallError ? error.code : safeErrorCode(error)).toLowerCase();
  return /^[a-z0-9_.-]{1,64}$/.test(code) ? code : "unknown";
}

/** Plain text for a table: no NUL (Postgres refuses it), no lone surrogates, trimmed. */
const clean = (text: string) => text.replaceAll("\u0000", "").toWellFormed().trim();

/** The answer of the model, cleaned of what a table or a plain-text screen cannot hold. A string that empties out is dropped. */
function cleanObject(object: AnalysisObject): AnalysisObject {
  const list = (items: string[]) => items.map(clean).filter((item) => item.length > 0);
  return { ...object, summaryEs: clean(object.summaryEs), summaryEn: clean(object.summaryEn), topics: list(object.topics), unanswered: list(object.unanswered) };
}

/** What `idleForAnalysis` is told we have: a failed run is a candidate again until its runs are spent. */
async function analyzedEntries(since: Date): Promise<Array<{ id: string; analyzedUntil: Date; runs: number }>> {
  const rows = await guarded(() =>
    getDb()
      .select({ id: anaAnalyses.conversationId, analyzedUntil: anaAnalyses.analyzedUntil, runs: anaAnalyses.runs, status: anaAnalyses.status })
      .from(anaAnalyses)
      .where(gte(anaAnalyses.analyzedUntil, new Date(since.getTime() - ANALYZED_MARGIN_MS)))
      .orderBy(desc(anaAnalyses.analyzedAt))
      .limit(MAX_ANALYZED_ENTRIES),
  );
  return rows.map((row) => ({ id: row.id, runs: row.runs, analyzedUntil: row.status === "failed" ? new Date(0) : row.analyzedUntil }));
}

interface Saved {
  conversation: IdleConversation;
  lastMessageAt: Date;
  model: string;
  /** The answer, or the code of the failed run. */
  result: { object: AnalysisObject } | { errorCode: string };
}

/** Saves a run, counting it. The conversation is asked about right before: one that was deleted meanwhile leaves no row (ANA-D5). */
async function save({ conversation, lastMessageAt, model, result }: Saved): Promise<"done" | "failed" | "gone"> {
  if ((await existingIds([conversation.id])).length === 0) return "gone";
  const object = "object" in result ? result.object : undefined;
  const values = {
    conversationId: conversation.id,
    clientId: conversation.clientId,
    botId: conversation.botId,
    appearanceId: conversation.appearanceId,
    analyzedUntil: lastMessageAt,
    status: object ? ("done" as const) : ("failed" as const),
    errorCode: "errorCode" in result ? result.errorCode : null,
    summaryEs: object?.summaryEs ?? null,
    summaryEn: object?.summaryEn ?? null,
    intent: object?.intent ?? null,
    topics: object?.topics ?? [],
    sentiment: object?.sentiment ?? null,
    resolution: object?.resolution ?? null,
    unanswered: object?.unanswered ?? [],
    flag: object?.flag ?? null,
    model,
  };
  const { conversationId: _id, ...update } = values;
  await guarded(() =>
    getDb()
      .insert(anaAnalyses)
      .values({ ...values, runs: 1 })
      .onConflictDoUpdate({
        target: anaAnalyses.conversationId,
        set: { ...update, runs: sql`${anaAnalyses.runs} + 1`, analyzedAt: sql`now()` },
        // Two passes cannot take a conversation over its cap: the second one's write is dropped.
        setWhere: sql`${anaAnalyses.runs} < ${ANALYTICS_LIMITS.maxRuns}`,
      }),
  );
  return object ? "done" : "failed";
}

/** One conversation: the budget, the text, the model and the save. */
async function analyzeOne(conversation: IdleConversation, model: string, deps: Deps): Promise<"done" | "failed" | "gone" | "skipped"> {
  const bot = await agentConfig(conversation.botId);
  if (!bot) return "skipped";
  if (!(await checkBudget({ clientId: conversation.clientId, botId: conversation.botId })).allowed) return "skipped";
  const input = await analysisInput(conversation.id);
  if (!input) return "skipped";

  const request: GenerateObjectInput = {
    clientId: conversation.clientId,
    botId: conversation.botId,
    conversationId: conversation.id,
    appearanceId: conversation.appearanceId,
    purpose: "analytics",
    model,
    schema: analysisSchema,
    system: SYSTEM_PROMPT,
    prompt: transcriptPrompt(input.messages),
    privacy: { dataCollection: "deny", zdr: bot.zdr },
    maxOutputTokens: ANALYTICS_LIMITS.maxOutputTokens,
    abortSignal: AbortSignal.timeout(deps.timeoutMs),
  };
  let result: Saved["result"];
  try {
    const answer = analysisSchema.safeParse((await deps.generateObject(request)).object);
    result = answer.success ? { object: cleanObject(answer.data) } : { errorCode: "schema_mismatch" };
  } catch (error) {
    // No key is a state to fix, not a failure of the conversation: it must not use up its runs.
    if (error instanceof MissingApiKeyError) return "skipped";
    result = { errorCode: codeOf(error) };
  }
  const saved = await save({ conversation, lastMessageAt: input.lastMessageAt, model, result });
  if (saved === "failed" && "errorCode" in result) {
    const [row] = await guarded(() => getDb().select({ runs: anaAnalyses.runs }).from(anaAnalyses).where(sql`${anaAnalyses.conversationId} = ${conversation.id}`));
    await record({
      level: "warn",
      code: "analytics.analysis_failed",
      clientId: conversation.clientId,
      subjectType: "conversation",
      subjectId: conversation.id,
      data: { errorCode: result.errorCode, run: row?.runs ?? 1 },
    });
  }
  return saved;
}

/** Runs `fn` over `items`, `size` at a time. */
async function inPool<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = Array.from({ length: items.length }) as R[];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await fn(items[index] as T);
      }
    }),
  );
  return out;
}

/**
 * One pass of the analysis (ANA-D3). With a model set, it takes the conversations of the last 7 days that have been
 * idle long enough and have no analysis of their last message, and analyses up to 25 of them, 2 at a time: the
 * budget of the bot first (a bot at its cap, or a client without a ready account, is left for a later pass and
 * counts no run), then the text, then one call to `models.generateObject` (cost with the purpose `analytics` and the
 * conversation's attribution), then the save, which counts the run. A conversation is analysed 3 times at most.
 * It changes nothing of the conversation, the bot or the lead. A second call while one runs does nothing.
 */
export async function analyzeIdle(given: Partial<Deps> = {}): Promise<PassResult> {
  const result: PassResult = { done: 0, failed: 0, skipped: 0 };
  if (running) return result;
  running = true;
  try {
    const deps = { ...defaultDeps(), ...given };
    const settings = await readSettings();
    if (settings.model === null) return result;
    const { model } = settings;

    const since = new Date(deps.now().getTime() - ANALYTICS_LIMITS.windowDays * 24 * 3600 * 1000);
    const analyzed = await analyzedEntries(since);
    const deadline = deps.now().getTime() + deps.passBudgetMs;
    const skip = new Set<string>();
    let attempted = 0;
    for (let page = 0; page < MAX_PAGES && attempted < ANALYTICS_LIMITS.perPass && skip.size < MAX_SKIPPED && deps.now().getTime() < deadline; page++) {
      const candidates = await idleForAnalysis({
        idleMinutes: settings.idleMinutes,
        since,
        limit: ANALYTICS_LIMITS.perPass - attempted,
        analyzed,
        maxRuns: ANALYTICS_LIMITS.maxRuns,
        skip: [...skip],
      });
      if (candidates.length === 0) break;
      const outcomes = await inPool(candidates, ANALYTICS_LIMITS.concurrency, async (conversation) => {
        if (deps.now().getTime() >= deadline) return "skipped" as const;
        return analyzeOne(conversation, model, deps);
      });
      for (const [index, outcome] of outcomes.entries()) {
        const conversation = candidates[index] as IdleConversation;
        // Whatever happened, it is not asked for again in this pass: its row is saved, or it waits for a later one.
        skip.add(conversation.id);
        if (outcome === "skipped") result.skipped++;
        else {
          attempted++;
          if (outcome === "done") result.done++;
          if (outcome === "failed") result.failed++;
        }
      }
    }
    return result;
  } finally {
    running = false;
  }
}
