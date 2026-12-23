import { budgetNow } from "./budget-cache";

// The turns running now, by bot, so that a turn is admitted knowing about the ones whose cost is not written yet
// (MDL-D12). In memory, as BubbleChat runs a single web process, and on globalThis for the reason of budget-cache.ts.
const STATE_KEY = Symbol.for("bubblechat.models.running-turns");

// A turn that neither released nor renewed by then was lost and stops counting. A turn has no time limit: it renews while it runs.
const TURN_TTL_MS = 5 * 60_000;

interface RunningTurn {
  until: number;
}

function state(): Map<string, Set<RunningTurn>> {
  const holder = globalThis as { [STATE_KEY]?: Map<string, Set<RunningTurn>> };
  holder[STATE_KEY] ??= new Map();
  return holder[STATE_KEY];
}

/** The place a turn holds in its bot's spend cap while it runs. */
export interface TurnReservation {
  /** Call it at least every minute while the turn runs: one that is not renewed stops counting after 5 minutes. */
  renew(): void;
  /** Call it once the model call is recorded, however it ended, or when the turn ends without one. */
  release(): void;
}

/** Counts one more running turn of the bot, in one synchronous step; `ahead` is how many were running before it. */
export function startTurn(botId: string): TurnReservation & { ahead: number } {
  const bots = state();
  const now = budgetNow().getTime();
  const turns = bots.get(botId) ?? new Set<RunningTurn>();
  for (const turn of turns) if (turn.until <= now) turns.delete(turn);
  const ahead = turns.size;
  const own = { until: now + TURN_TTL_MS };
  turns.add(own);
  bots.set(botId, turns);
  return {
    ahead,
    renew() {
      own.until = budgetNow().getTime() + TURN_TTL_MS;
    },
    release() {
      turns.delete(own);
      if (turns.size === 0 && bots.get(botId) === turns) bots.delete(botId);
    },
  };
}
