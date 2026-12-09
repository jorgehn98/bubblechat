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
}

function state(): CacheState {
  const holder = globalThis as { [STATE_KEY]?: CacheState };
  holder[STATE_KEY] ??= { entries: new Map(), now: Date.now };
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

export function cacheDecision(clientId: string, botId: string, decision: BudgetDecision): void {
  const { entries, now } = state();
  if (entries.size >= MAX_ENTRIES) {
    for (const [key, entry] of entries) if (entry.expiresAt <= now()) entries.delete(key);
    if (entries.size >= MAX_ENTRIES) entries.clear();
  }
  entries.set(botId, { clientId, decision, expiresAt: now() + BUDGET_CACHE_TTL_MS });
}

/** A change of the cap of a bot. */
export function invalidateBot(botId: string): void {
  state().entries.delete(botId);
}

/**
 * A change of the account status of a client drops every cached bot of it. The cache is per process:
 * a change made in the worker process reaches a web process within the TTL.
 */
export function invalidateClient(clientId: string): void {
  const { entries } = state();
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
