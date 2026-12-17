// Alerts per key, in memory: the instance runs one replica, like the widget's limits (CNV-D5). Counters reset
// when the process restarts. An anti-abuse limit per credential (ALR-D5), never a ceiling on visitors.
import { createFixedWindowLimiter, type FixedWindowLimiter, type RateLimitRefusal } from "@/platform/rate-limit";

const MAX_ALERTS = 120;
const WINDOW_MS = 60_000;
/** Far above the keys an instance has (one per client); past it the oldest window goes, nobody is refused for room. */
const MAX_KEYS = 10_000;

export type Refusal = RateLimitRefusal;
export type AlertLimiter = FixedWindowLimiter;

export function createAlertLimiter({ maxKeys = MAX_KEYS }: { maxKeys?: number } = {}): AlertLimiter {
  return createFixedWindowLimiter({ max: MAX_ALERTS, windowMs: WINDOW_MS, maxKeys });
}
