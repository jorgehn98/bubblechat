import { desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { z } from "zod";

import { agentConfig } from "@/cores/bots";
import { clientStatus } from "@/cores/clients";
import { analysisInput, existingIds, idleForAnalysis, type IdleConversation } from "@/cores/conversations";
import { checkBudget, generateObject, MissingApiKeyError, ModelCallError } from "@/cores/models";
import { getDb, safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

import { anaAnalyses } from "../schema";
import { guarded } from "./errors";
import { SYSTEM_PROMPT, transcriptPrompt } from "./prompt";
import { ANALYTICS_LIMITS, analysisRequestSchema, type AnalysisObject } from "./rules";
import { readSettings } from "./settings";

export const analyzeIdleJob = {
  name: "analytics.analyze-idle",
  // Every 5 minutes. No retries: the next pass takes up what is left. A pass that runs longer than the tick keeps
  // the one in progress alone (`running`); there is a single replica.
  options: { cron: "*/5 * * * *", retryLimit: 0, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** The call to `models.generateObject`, as the analysis needs it. Tests pass a fake. `models` limits the request to 60 s itself. */
export interface GenerateObjectInput {
  clientId: string;
  botId: string;
  conversationId: string;
  appearanceId: string;
  purpose: "analytics";
  model: string;
  schema: typeof analysisRequestSchema;
  system: string;
  prompt: string;
  privacy: { dataCollection: "deny"; zdr: boolean };
  /** The provider the instance pins for its analytics (ANA-D8); absent, OpenRouter chooses. */
  provider?: { slug: string; only: boolean };
}

export interface Deps {
  generateObject: (input: GenerateObjectInput) => Promise<{ turnId: string; object: unknown }>;
  /** The text of a conversation; tests wrap it to change the conversation between the selection and the read. */
  analysisInput: typeof analysisInput;
  /** Time after which the pass starts no more analyses; the ones running finish. */
  passBudgetMs: number;
  /** Most entries of what is already analysed that a pass passes on; tests lower it. */
  maxHints: number;
  now: () => Date;
}

const defaultDeps = (): Deps => ({ generateObject, analysisInput, passBudgetMs: 20 * 60 * 1000, maxHints: ANALYTICS_LIMITS.maxHints, now: () => new Date() });

export interface PassResult {
  /** Analyses that were saved as `done`. */
  done: number;
  /** Runs saved as `failed`. */
  failed: number;
  /** Conversations left for a later pass, with no run counted: budget denied, no key, the bot or the conversation gone or active again, already analysed. */
  skipped: number;
}

/** Day margin on the list of what is analysed: a conversation lasts 24 hours by default, or 30 days with conversation persistence (APP-D19); the hint list is only an optimisation because the row still enforces maxRuns. */
const ANALYZED_MARGIN_MS = 2 * 24 * 3600 * 1000;
/** Candidates read at a time, the most `idleForAnalysis` gives. */
const PAGE_SIZE = 100;
/** Bots a pass names to `idleForAnalysis` to leave out of the selection (it takes 200); the rest are left out here. */
const MAX_SKIPPED_BOTS = 150;

let running = false;

/** A code that fits the table's pattern and the event's id pattern. */
function codeOf(error: unknown): string {
  const code = (error instanceof ModelCallError ? error.code : safeErrorCode(error)).toLowerCase();
  return /^[a-z0-9_.-]{1,64}$/.test(code) ? code : "unknown";
}

/** Plain text for a table: no NUL (Postgres refuses it), no lone surrogates, trimmed. */
const clean = (text: string) => text.replaceAll("\u0000", "").toWellFormed().trim();

/** The text cleaned and cut to `max` UTF-16 units, never inside a surrogate pair: an answer that is too long is clipped, not refused. */
function fit(text: string, max: number): string {
  const cleaned = clean(text);
  if (cleaned.length <= max) return cleaned;
  return clean(cleaned.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""));
}

/**
 * The answer of the model, cleaned of what a table and a plain-text screen cannot hold and clipped to what the table takes
 * (ANA-D3): longer texts are cut and the topics and questions over the count are dropped. A summary, a topic or a question
 * that is empty once cleaned makes the whole answer unusable (null): it is a failed run, not a smaller analysis.
 */
function cleanObject(object: z.output<typeof analysisRequestSchema>): AnalysisObject | null {
  const list = object.topics.slice(0, ANALYTICS_LIMITS.topics).map((topic) => fit(topic, ANALYTICS_LIMITS.topicChars));
  const questions = object.unanswered.slice(0, ANALYTICS_LIMITS.unanswered).map((question) => fit(question, ANALYTICS_LIMITS.unansweredChars));
  const summaryEs = fit(object.summaryEs, ANALYTICS_LIMITS.summaryChars);
  const summaryEn = fit(object.summaryEn, ANALYTICS_LIMITS.summaryChars);
  const cleaned = { ...object, summaryEs, summaryEn, topics: list, unanswered: questions };
  return [cleaned.summaryEs, cleaned.summaryEn, ...list, ...questions].some((text) => text.length === 0) ? null : cleaned;
}

interface Row {
  runs: number;
  status: "done" | "failed";
  analyzedUntil: Date;
  analyzedAt: Date;
}

/** Whether a conversation with this saved row (if any) may be analysed now: runs left, its last message not analysed, and a failed run waited its time. */
function due(row: Row | undefined, lastMessageAt: Date, now: Date): boolean {
  if (!row) return true;
  if (row.runs >= ANALYTICS_LIMITS.maxRuns) return false;
  if (row.status === "done") return row.analyzedUntil.getTime() < lastMessageAt.getTime();
  return now.getTime() - row.analyzedAt.getTime() >= ANALYTICS_LIMITS.failedRetryMinutes * 60_000;
}

/**
 * What `idleForAnalysis` is told we have, from the most recently analysed. A failed run is a candidate again (date 1970) once
 * it waited its time, and not before (a date ahead), so a short outage of the provider does not spend the 3 runs.
 * It only spares reading what would be discarded anyway: past its cap the rows of each page say it (`rowsOf`).
 */
async function analyzedEntries(since: Date, deps: Deps): Promise<Array<{ id: string; analyzedUntil: Date; runs: number }>> {
  const rows = await guarded(() =>
    getDb()
      .select({ id: anaAnalyses.conversationId, analyzedUntil: anaAnalyses.analyzedUntil, analyzedAt: anaAnalyses.analyzedAt, runs: anaAnalyses.runs, status: anaAnalyses.status })
      .from(anaAnalyses)
      .where(gte(anaAnalyses.analyzedUntil, new Date(since.getTime() - ANALYZED_MARGIN_MS)))
      .orderBy(desc(anaAnalyses.analyzedAt))
      .limit(deps.maxHints),
  );
  const now = deps.now();
  const ahead = new Date(now.getTime() + 10 * 365 * 24 * 3600 * 1000);
  return rows.map((row) => ({
    id: row.id,
    runs: row.runs,
    analyzedUntil: row.status === "done" ? row.analyzedUntil : due(row, ahead, now) ? new Date(0) : ahead,
  }));
}

/** The saved rows of the conversations of one page. */
async function rowsOf(ids: string[]): Promise<Map<string, Row>> {
  const rows = await guarded(() =>
    getDb()
      .select({ id: anaAnalyses.conversationId, runs: anaAnalyses.runs, status: anaAnalyses.status, analyzedUntil: anaAnalyses.analyzedUntil, analyzedAt: anaAnalyses.analyzedAt })
      .from(anaAnalyses)
      .where(inArray(anaAnalyses.conversationId, ids)),
  );
  return new Map(rows.map((row) => [row.id, row]));
}

type Result = "done" | "failed" | "gone" | "skipped";
interface Outcome {
  result: Result;
  /** The bot cannot be analysed in this pass, so none of its conversations is asked for again. */
  denyBot?: true;
}

interface Saved {
  conversation: IdleConversation;
  lastMessageAt: Date;
  model: string;
  /** The answer, or the code of the failed run. */
  result: { object: AnalysisObject } | { errorCode: string };
}

/**
 * Saves a run, counting it. The conversation is asked about right before: one that was deleted meanwhile leaves no row (ANA-D5).
 * The write is guarded by the cap of runs, so two passes cannot take a conversation over it: when nothing was written, `skipped`.
 */
async function save({ conversation, lastMessageAt, model, result }: Saved): Promise<{ result: Result; runs: number }> {
  if ((await existingIds([conversation.id])).length === 0) return { result: "gone", runs: 0 };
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
  const written = await guarded(() =>
    getDb()
      .insert(anaAnalyses)
      .values({ ...values, runs: 1 })
      .onConflictDoUpdate({
        target: anaAnalyses.conversationId,
        set: { ...update, runs: sql`${anaAnalyses.runs} + 1`, analyzedAt: sql`now()` },
        setWhere: sql`${anaAnalyses.runs} < ${ANALYTICS_LIMITS.maxRuns}`,
      })
      .returning({ runs: anaAnalyses.runs }),
  );
  const [row] = written;
  if (!row) return { result: "skipped", runs: 0 };
  return { result: object ? "done" : "failed", runs: row.runs };
}

/** What every analysis of a pass asks for: the model and the provider of the settings. */
interface Target {
  model: string;
  provider?: { slug: string; only: boolean };
}

/** One conversation: the row, the bot, the budget, the text, the model and the save. */
async function analyzeOne(conversation: IdleConversation, { model, provider }: Target, deps: Deps, deniedBots: ReadonlySet<string>): Promise<Outcome> {
  if (deniedBots.has(conversation.botId)) return { result: "skipped" };
  // The cap of runs and the last message already analysed are read here from the row itself, whatever the list passed to the selection held.
  const [row] = await guarded(() =>
    getDb()
      .select({ runs: anaAnalyses.runs, status: anaAnalyses.status, analyzedUntil: anaAnalyses.analyzedUntil, analyzedAt: anaAnalyses.analyzedAt })
      .from(anaAnalyses)
      .where(eq(anaAnalyses.conversationId, conversation.id)),
  );
  if (!due(row, conversation.lastMessageAt, deps.now())) return { result: "skipped" };

  // A bot that was paused or switched off is analysed all the same: the conversation happened, and the analysis only informs.
  const bot = await agentConfig(conversation.botId);
  if (!bot) return { result: "skipped", denyBot: true };
  // A conversation whose client is not the bot's owner is not trusted with the bot's privacy settings: left alone, and only it.
  if (bot.clientId !== conversation.clientId) return { result: "skipped" };
  // Archiving a client switches its service off: its transcripts go to no model. Restored within the window, they are analysed.
  if ((await clientStatus(bot.clientId)) !== "active") return { result: "skipped", denyBot: true };
  if (!(await checkBudget({ clientId: conversation.clientId, botId: conversation.botId })).allowed) return { result: "skipped", denyBot: true };

  const input = await deps.analysisInput(conversation.id);
  if (!input) return { result: "skipped" };
  // A message arrived after the selection: the conversation is active again and is never analysed while it is.
  if (input.lastMessageAt.getTime() !== conversation.lastMessageAt.getTime()) return { result: "skipped" };

  const request: GenerateObjectInput = {
    clientId: conversation.clientId,
    botId: conversation.botId,
    conversationId: conversation.id,
    appearanceId: conversation.appearanceId,
    purpose: "analytics",
    model,
    schema: analysisRequestSchema,
    system: SYSTEM_PROMPT,
    prompt: transcriptPrompt(input.messages),
    privacy: { dataCollection: "deny", zdr: bot.zdr },
    ...(provider ? { provider } : {}),
  };
  let result: Saved["result"];
  try {
    const answer = analysisRequestSchema.safeParse((await deps.generateObject(request)).object);
    const cleaned = answer.success ? cleanObject(answer.data) : null;
    result = cleaned ? { object: cleaned } : { errorCode: "schema_mismatch" };
  } catch (error) {
    // No key is a state to fix, not a failure of the conversation: it must not use up its runs.
    if (error instanceof MissingApiKeyError) return { result: "skipped", denyBot: true };
    result = { errorCode: codeOf(error) };
  }
  let saved: Awaited<ReturnType<typeof save>>;
  try {
    saved = await save({ conversation, lastMessageAt: input.lastMessageAt, model, result });
  } catch (error) {
    // The call was paid for and its answer cannot be stored. Without a row no run would be counted and every pass would pay again:
    // a failed row, with the same guarded write, brings the cap of 3 runs and the 30-minute wait back. If that fails too the error
    // goes up and the pass records it (`analytics.analysis_error`).
    if (!("object" in result)) throw error;
    result = { errorCode: "store_failed" };
    saved = await save({ conversation, lastMessageAt: input.lastMessageAt, model, result });
  }
  if (saved.result === "failed" && "errorCode" in result) {
    await record({
      level: "warn",
      code: "analytics.analysis_failed",
      clientId: conversation.clientId,
      subjectType: "conversation",
      subjectId: conversation.id,
      data: { errorCode: result.errorCode, run: saved.runs },
    });
  }
  return { result: saved.result };
}

/** Runs `fn` over `items`, `size` at a time. `fn` must not throw: the pass waits for every worker before it lets go of its lock. */
async function inPool<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = Array.from({ length: items.length }) as R[];
  let next = 0;
  await Promise.allSettled(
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
 * idle long enough and have no analysis of their last message, and analyses up to 100 of them, 2 at a time: the
 * budget of the bot first (a bot at its cap, or a client without a ready account, is left for a later pass and
 * counts no run), then the text, then one call to `models.generateObject` (cost with the purpose `analytics` and the
 * conversation's attribution), then the save, which counts the run. A conversation is analysed 3 times at most.
 * It changes nothing of the conversation, the bot or the lead. A second call while one runs does nothing. An error
 * of one conversation (a failing database, say) is recorded as `analytics.analysis_error` with its code and leaves that
 * conversation for a later pass; it does not stop the others.
 */
export async function analyzeIdle(given: Partial<Deps> = {}): Promise<PassResult> {
  const result: PassResult = { done: 0, failed: 0, skipped: 0 };
  if (running) return result;
  running = true;
  try {
    const deps = { ...defaultDeps(), ...given };
    const settings = await readSettings();
    if (settings.model === null) return result;
    const target: Target = {
      model: settings.model,
      ...(settings.provider === null ? {} : { provider: { slug: settings.provider, only: settings.providerOnly } }),
    };

    const since = new Date(deps.now().getTime() - ANALYTICS_LIMITS.windowDays * 24 * 3600 * 1000);
    const analyzed = await analyzedEntries(since, deps);

    const deadline = deps.now().getTime() + deps.passBudgetMs;
    const deniedBots = new Set<string>();
    let attempted = 0;
    let after: { position: string; id: string } | undefined;
    // Every page goes on from the one before, so what is discarded never hides what comes after it.
    while (attempted < ANALYTICS_LIMITS.perPass && deps.now().getTime() < deadline) {
      const page = await idleForAnalysis({
        idleMinutes: settings.idleMinutes,
        since,
        limit: PAGE_SIZE,
        analyzed,
        maxRuns: ANALYTICS_LIMITS.maxRuns,
        after,
        skipBots: [...deniedBots].slice(0, MAX_SKIPPED_BOTS),
      });
      const last = page.at(-1);
      if (!last) break;
      after = { position: last.position, id: last.id };
      const rows = await rowsOf(page.map((conversation) => conversation.id));
      const queue = page.filter((conversation) => due(rows.get(conversation.id), conversation.lastMessageAt, deps.now()));
      result.skipped += page.length - queue.length;
      while (queue.length > 0 && attempted < ANALYTICS_LIMITS.perPass && deps.now().getTime() < deadline) {
        const candidates = queue.splice(0, ANALYTICS_LIMITS.perPass - attempted);
        const outcomes = await inPool(candidates, ANALYTICS_LIMITS.concurrency, async (conversation): Promise<Outcome> => {
          if (deps.now().getTime() >= deadline) return { result: "skipped" };
          try {
            return await analyzeOne(conversation, target, deps, deniedBots);
          } catch (error) {
            // Most likely the database is what failed, and the event is written there too: it must not take the worker down.
            await record({ level: "warn", code: "analytics.analysis_error", clientId: conversation.clientId, subjectType: "conversation", subjectId: conversation.id, data: { errorCode: codeOf(error) } }).catch(() => false);
            return { result: "skipped" };
          }
        });
        for (const index of candidates.keys()) {
          const conversation = candidates[index] as IdleConversation;
          const outcome = outcomes[index] ?? { result: "skipped" as const };
          if (outcome.denyBot) deniedBots.add(conversation.botId);
          if (outcome.result === "skipped") result.skipped++;
          else {
            attempted++;
            if (outcome.result === "done") result.done++;
            if (outcome.result === "failed") result.failed++;
          }
        }
      }
    }
    return result;
  } finally {
    running = false;
  }
}
