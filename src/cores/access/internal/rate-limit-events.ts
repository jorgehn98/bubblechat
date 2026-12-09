import { getIP } from "better-auth/api";

import { record } from "@/platform/events";

// One event per address and block: a client that keeps knocking must not fill the event log. In memory, like the
// other limits' notices (one replica); a restart can record a block still running once more.
const MAX_ADDRESSES = 1000;

// Shared through globalThis for the same reason as the auth instance: Next.js can load a module twice.
const NOTIFIED = Symbol.for("bubblechat.sign-in-blocks");
const holder = globalThis as typeof globalThis & { [NOTIFIED]?: Map<string, number> };

/**
 * Records `access.sign_in_rate_limited` the first time the limiter refuses an address in a window. The address only
 * keys the memory above (as the limiter keys it, an IPv6 by its /64): the event carries nothing about who it was.
 * It does not wait for the write, so a refusal takes as long as it did.
 */
export function noteSignInBlocked(request: Request, options: Parameters<typeof getIP>[1], retryAfterSeconds: number): void {
  const notified = (holder[NOTIFIED] ??= new Map());
  const now = Date.now();
  const address = getIP(request, options) ?? "";
  if ((notified.get(address) ?? 0) > now) return;
  for (const [key, until] of notified) if (until <= now) notified.delete(key);
  // Full of live blocks: what is already recorded says it.
  if (notified.size >= MAX_ADDRESSES) return;
  notified.set(address, now + retryAfterSeconds * 1000);
  void record({ level: "warn", code: "access.sign_in_rate_limited" });
}
