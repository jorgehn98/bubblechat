import { record } from "@/platform/events";

import { SIGN_IN_WINDOW_SECONDS } from "./auth";

// One event per window of the limit, whoever is blocked: the event names nobody, so one per address would only let
// a caller with many addresses fill the log. In memory (one replica); a restart can record the same window again.
// Shared through globalThis for the same reason as the auth instance: Next.js can load a module twice.
const STATE = Symbol.for("bubblechat.sign-in-blocks");
const holder = globalThis as typeof globalThis & { [STATE]?: { until: number; refused: number } };

/**
 * Records `access.sign_in_rate_limited` for the first refusal of a window, with how many sign-ins were refused since
 * the previous event (this one included). It does not wait for the write, so a refusal takes as long as it did.
 */
export function noteSignInBlocked(): void {
  const state = (holder[STATE] ??= { until: 0, refused: 0 });
  state.refused += 1;
  const now = Date.now();
  if (state.until > now) return;
  state.until = now + SIGN_IN_WINDOW_SECONDS * 1000;
  void record({ level: "warn", code: "access.sign_in_rate_limited", data: { refusedSincePrevious: state.refused } });
  state.refused = 0;
}
