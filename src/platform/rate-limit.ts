/**
 * Fixed-window request limiter kept in memory (one replica per instance, like the widget's limits).
 * It is an anti-abuse limit per credential, never a ceiling on visitors or on the model's work; a full
 * map gives up its oldest key instead of refusing a new one.
 */

export interface RateLimitRefusal {
  retryAfterSeconds: number;
  /** True for the first refusal of the window: the only one callers should report. */
  first: boolean;
}

export interface FixedWindowLimiter {
  /** Counts a request of the key: null when it fits, else when to retry. A refused one does not count. */
  take(keyId: string, now?: number): RateLimitRefusal | null;
  readonly size: number;
}

interface Window {
  count: number;
  resetAt: number;
  notified: boolean;
}

export function createFixedWindowLimiter({
  max,
  windowMs,
  maxKeys,
}: {
  max: number;
  windowMs: number;
  maxKeys: number;
}): FixedWindowLimiter {
  // Fixed windows from the key's first request, kept in the order they started, which is the order they end.
  const windows = new Map<string, Window>();
  return {
    take(keyId, now = Date.now()) {
      const live = windows.get(keyId);
      if (live && live.resetAt > now) {
        if (live.count < max) {
          live.count += 1;
          return null;
        }
        const first = !live.notified;
        live.notified = true;
        return { retryAfterSeconds: Math.max(1, Math.ceil((live.resetAt - now) / 1000)), first };
      }
      // A new window goes to the end, where the newest are; a full map gives up its oldest.
      windows.delete(keyId);
      if (windows.size >= maxKeys) windows.delete(windows.keys().next().value as string);
      windows.set(keyId, { count: 1, resetAt: now + windowMs, notified: false });
      return null;
    },
    get size() {
      return windows.size;
    },
  };
}
