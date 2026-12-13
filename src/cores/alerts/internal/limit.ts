// Alerts per key, in memory: the instance runs one replica, like the widget's limits (CNV-D5). Counters reset
// when the process restarts. An anti-abuse limit per credential (ALR-D5), never a ceiling on visitors.

const MAX_ALERTS = 120;
const WINDOW_MS = 60_000;
/** Far above the keys an instance has (one per client); past it the oldest window goes, nobody is refused for room. */
const MAX_KEYS = 10_000;

interface Window {
  count: number;
  resetAt: number;
  /** Whether a refusal in this window was already reported. */
  notified: boolean;
}

export interface Refusal {
  retryAfterSeconds: number;
  /** True for the first refusal of the window: the only one that records an event. */
  first: boolean;
}

export interface AlertLimiter {
  /** Counts an alert of the key: null when it fits, else when to retry. A refused one does not count. */
  take(keyId: string, now?: number): Refusal | null;
  readonly size: number;
}

export function createAlertLimiter({ maxKeys = MAX_KEYS }: { maxKeys?: number } = {}): AlertLimiter {
  // Fixed windows from the key's first alert, kept in the order they started, which is the order they end.
  const windows = new Map<string, Window>();
  return {
    take(keyId, now = Date.now()) {
      const live = windows.get(keyId);
      if (live && live.resetAt > now) {
        if (live.count < MAX_ALERTS) {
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
      windows.set(keyId, { count: 1, resetAt: now + WINDOW_MS, notified: false });
      return null;
    },
    get size() {
      return windows.size;
    },
  };
}