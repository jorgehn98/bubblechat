// Next.js may load this module more than once (instrumentation and route bundles), so the
// cache lives on globalThis, as the job registry does (platform/jobs/worker.ts): a command that
// invalidates it must reach the cache the public routes read.
const STATE_KEY = Symbol.for("bubblechat.models.budget-cache");

export interface BudgetDecision {
  allowed: boolean;
  /**
   * Why it is not allowed: `cap`, the bot reached its spend cap or hourly ceiling; `account`, the client has
   * an OpenRouter account that is not ready (and the instance key is never used instead). Internal: the
   * visitor never learns it (PUB-D3).
   */
  reason?: "cap" | "account";
}

export const BUDGET_CACHE_TTL_MS = 30_000;
// Bots are real bots (the status of an appearance is read first), so this is a guard, not a policy.
const MAX_ENTRIES = 10_000;

interface Entry {
  clientId: string;
  decision: BudgetDecision;
  expiresAt: number;
}

interface CacheState {
  entries: Map<string, Entry>;
  now: () => number;
  // Bumped by every invalidation, so a decision computed before one is not stored after it (see `generationsOf`).
  botGenerations: Map<string, number>;
  clientGenerations: Map<string, number>;
}

function state(): CacheState {
  const holder = globalThis as { [STATE_KEY]?: CacheState };
  holder[STATE_KEY] ??= { entries: new Map(), now: Date.now, botGenerations: new Map(), clientGenerations: new Map() };
  return holder[STATE_KEY];
}

export function cachedDecision(clientId: string, botId: string): BudgetDecision | undefined {
  const { entries, now } = state();
  const entry = entries.get(botId);
  if (!entry) return undefined;
  if (entry.expiresAt <= now() || entry.clientId !== clientId) {
    entries.delete(botId);
    return undefined;
  }
  return entry.decision;
}

/** What a decision is computed against: take it before the first query and hand it to `cacheDecision`. */
export interface Generations {
  bot: number;
  client: number;
}

export function generationsOf(clientId: string, botId: string): Generations {
  const { botGenerations, clientGenerations } = state();
  return { bot: botGenerations.get(botId) ?? 0, client: clientGenerations.get(clientId) ?? 0 };
}

/**
 * Stores a decision unless the cap of the bot or the account of the client changed since `seen` was taken:
 * the queries that made it may have read the old state, and a stale decision would then outlive the
 * invalidation for the whole TTL. The caller still returns it, as it is no older than the request.
 */
export function cacheDecision(clientId: string, botId: string, decision: BudgetDecision, seen: Generations): void {
  const current = generationsOf(clientId, botId);
  if (current.bot !== seen.bot || current.client !== seen.client) return;
  const { entries, now } = state();
  if (entries.size >= MAX_ENTRIES) {
    for (const [key, entry] of entries) if (entry.expiresAt <= now()) entries.delete(key);
    if (entries.size >= MAX_ENTRIES) entries.clear();
  }
  entries.set(botId, { clientId, decision, expiresAt: now() + BUDGET_CACHE_TTL_MS });
}

/** A change of the cap of a bot. */
export function invalidateBot(botId: string): void {
  const { entries, botGenerations } = state();
  botGenerations.set(botId, (botGenerations.get(botId) ?? 0) + 1);
  entries.delete(botId);
}

/**
 * A change of the account status of a client drops every cached bot of it. The cache is per process:
 * a change made in the worker process reaches a web process within the TTL.
 */
export function invalidateClient(clientId: string): void {
  const { entries, clientGenerations } = state();
  clientGenerations.set(clientId, (clientGenerations.get(clientId) ?? 0) + 1);
  for (const [botId, entry] of entries) if (entry.clientId === clientId) entries.delete(botId);
}

/** The current instant by the cache's clock, which also times the spend windows, so a test controls both. */
export const budgetNow = (): Date => new Date(state().now());

/** Test seam: empties the cache and sets the clock it uses (the real one when omitted). */
export function resetBudgetCache(now: () => number = Date.now): void {
  const current = state();
  current.entries.clear();
  current.now = now;
}
