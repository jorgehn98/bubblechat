/** A tool's JSON is at most 64 KB. Whole entries are left out and `truncated` says so; a string is never cut. */

const MAX_OUTPUT_BYTES = 64 * 1024;

const fits = (value: unknown) => Buffer.byteLength(JSON.stringify(value)) <= MAX_OUTPUT_BYTES;

/** The most entries, up to `length`, for which `build` fits; 0 when not even one does. */
function most(length: number, build: (kept: number) => unknown): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(build(middle))) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Cuts the named lists from their end, one after another, until the output fits. */
export function cutLists<T extends object>(output: T, keys: ReadonlyArray<keyof T>): T & { truncated: boolean } {
  let result = { ...output, truncated: false };
  if (fits(result)) return result;
  result.truncated = true;
  for (const key of keys) {
    const list = result[key] as unknown[];
    const withFirst = (kept: number) => ({ ...result, [key]: list.slice(0, kept) });
    result = withFirst(most(list.length, withFirst));
    if (fits(result)) break;
  }
  return result;
}

interface PageOf<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
  /** Only on the lists whose total stops counting. */
  totalCapped?: boolean;
}

/**
 * A page that does not fit is read again with the size that does, so `nextCursor` is the core's own and skips
 * nothing. An entry too big on its own is left out, and the cursor goes past it.
 */
export async function fittedPage<T>(limit: number, read: (limit: number) => Promise<PageOf<T>>): Promise<PageOf<T> & { truncated: boolean }> {
  let size = limit;
  let truncated = false;
  for (;;) {
    const { items, ...page } = await read(size);
    const output = { items, ...page, truncated };
    if (fits(output)) return output;
    if (items.length <= 1) return { ...page, items: [], truncated: true };
    truncated = true;
    size = Math.max(1, most(items.length, (kept) => ({ ...output, items: items.slice(0, kept), truncated })));
  }
}

/**
 * A transcript loses its oldest messages, and with them the tool calls before the oldest one kept, as
 * `conversations.transcript` does; then the oldest calls of the newest message, and last that message.
 */
export function fittedTranscript<T extends { messages: Array<{ at: Date }>; toolCalls: Array<{ at: Date }>; truncated: boolean }>(output: T): T {
  if (fits(output)) return output;
  const { messages, toolCalls } = output;
  const newest = (kept: number) => {
    const shown = messages.slice(messages.length - kept);
    const since = shown[0]?.at;
    const calls = kept === messages.length ? toolCalls : toolCalls.filter((call) => since !== undefined && call.at >= since);
    return { ...output, messages: shown, toolCalls: calls, truncated: true };
  };
  const kept = most(messages.length, newest);
  if (kept > 0) return newest(kept);
  const last = newest(Math.min(1, messages.length));
  const withCalls = (count: number) => ({ ...last, toolCalls: last.toolCalls.slice(last.toolCalls.length - count) });
  const result = withCalls(most(last.toolCalls.length, withCalls));
  return fits(result) ? result : { ...result, messages: [] };
}
