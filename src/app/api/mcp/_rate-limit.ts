// Requests per token of the MCP surface, in memory: the instance runs one replica, like the widget's limits.
// Keyed by the token's id, never by the client's IP.

const MAX_REQUESTS = 60;
const WINDOW_MS = 60_000;
/** Far above the 10 tokens that can be active; the least recently used one is dropped. */
const MAX_TOKENS = 100;

const recent = new Map<string, number[]>();

/** Counts a request of the token: null when it fits, else the seconds until one does. A refused one does not count. */
export function takeRequest(tokenId: string, now = Date.now()): number | null {
  const times = (recent.get(tokenId) ?? []).filter((at) => at > now - WINDOW_MS);
  // Reinserted, so the first key is always the least recently used.
  recent.delete(tokenId);
  if (recent.size >= MAX_TOKENS) recent.delete(recent.keys().next().value as string);
  recent.set(tokenId, times);
  if (times.length >= MAX_REQUESTS) return Math.max(1, Math.ceil((times[0]! + WINDOW_MS - now) / 1000));
  times.push(now);
  return null;
}
