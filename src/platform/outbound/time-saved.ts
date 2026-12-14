import type { OutboundResponse } from "./request";

/** The response header where an operator's flow says how many minutes of work a call saved. */
export const TIME_SAVED_HEADER = "X-BubbleChat-Time-Saved";
/** One working day: a flow that reports more has the wrong unit. */
export const MAX_TIME_SAVED_MINUTES = 480;

/** The minutes a response reported, `absent` when it said nothing, `invalid` when what it said is not a whole number from 0 to 480. */
export type TimeSaved = number | "absent" | "invalid";

/** Reads a response asked for with `readHeaders: [TIME_SAVED_HEADER]`. Repeated is `invalid`, even with equal values. */
export function timeSavedOf(response: Pick<OutboundResponse, "readHeaders">): TimeSaved {
  const [value, ...repeated] = response.readHeaders?.[TIME_SAVED_HEADER.toLowerCase()] ?? [];
  if (value === undefined) return "absent";
  if (repeated.length > 0 || !/^\d{1,3}$/.test(value) || Number(value) > MAX_TIME_SAVED_MINUTES) return "invalid";
  return Number(value);
}

/** What is stored: the minutes, or null for a response that did not report any that count. */
export const reportedMinutes = (timeSaved: TimeSaved): number | null => (typeof timeSaved === "number" ? timeSaved : null);
