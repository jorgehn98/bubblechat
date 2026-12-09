import { idSchema } from "@/platform/events/codes";
import type { Appearance, Language } from "@/cores/appearances";
import type { TranscriptToolCall } from "@/cores/conversations";
import type { ConversationUsage } from "@/cores/models";
import type { Locale } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

/** The filters a conversations URL carries: ids and dates, never text of a conversation. */
export type ListQuery = { bot?: string; appearance?: string; from?: string; to?: string; cursor?: string };

/** `/conversations` with the given query; empty values are left out of the URL. */
export function conversationsHref(query: ListQuery): string {
  const params = new URLSearchParams();
  for (const key of ["bot", "appearance", "from", "to", "cursor"] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  const search = params.toString();
  return search ? `/conversations?${search}` : "/conversations";
}

/** A bot or appearance id from the URL, or undefined: anything else is dropped, never echoed. */
export function idParam(value: string | undefined): string | undefined {
  const id = value?.trim();
  return id !== undefined && idSchema.safeParse(id).success ? id : undefined;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` date that exists in the calendar and in the years the core accepts, or undefined. */
export function dayParam(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (text === undefined || !DAY.test(text)) return undefined;
  const parsed = new Date(`${text}T00:00:00Z`);
  // The round trip rejects impossible dates such as 02-30, which Date would move to March.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) return undefined;
  const year = parsed.getUTCFullYear();
  return year >= 1970 && year <= 2999 ? text : undefined;
}

/**
 * The estimated cost of a conversation as money text, or undefined when it has none
 * (no usage recorded, or no cost known yet). The decimal text goes to Intl as it is,
 * so no float rounding touches it; a partial total reads "≥ …" through `atLeast`.
 */
export function costText(
  locale: Locale,
  usage: ConversationUsage | undefined,
  patterns: { atLeast: string; below: string },
): string | undefined {
  if (usage?.costUsd == null) return undefined;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
  const text = money.format(usage.costUsd as `${number}`);
  if (!usage.costComplete) return fill(patterns.atLeast, { cost: text });
  // A positive cost under half a millionth would read as free: say it is below the smallest amount shown.
  const rounded = !/[1-9]/.test(text) && /[1-9]/.test(usage.costUsd);
  return rounded ? fill(patterns.below, { min: money.format("0.000001") }) : text;
}

/** The language's name in the panel's language; the code itself when it is not one Intl knows. */
export function languageName(locale: Locale, code: string): string {
  try {
    const name = new Intl.DisplayNames(locale, { type: "language" }).of(code) ?? code;
    // Spanish names come lowercase ("español"); the value stands alone in the header.
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    return code;
  }
}

/**
 * The AI notice and privacy layer of the appearance, in the conversation's language when the
 * appearance has it (`en-GB` counts as `en`), else in its first one. These are the
 * appearance's current texts: if they were edited after the conversation, the visitor saw an
 * earlier version.
 */
export function noticesOf(
  appearance: Pick<Appearance, "languages" | "texts">,
  language: string,
): { aiNotice: string; privacy: string } | undefined {
  const primary = language.split("-")[0]?.toLowerCase();
  const lang = (appearance.languages.find((l) => l === primary) ?? appearance.languages[0]) as Language | undefined;
  const texts = lang === undefined ? undefined : appearance.texts[lang];
  return texts && { aiNotice: texts.aiNotice, privacy: texts.privacy };
}


/** A tool call's time in seconds with one decimal, in the panel's language ("1,2 s", "1.2 s"); under 100 ms it is "< 0,1 s". */
export function durationText(locale: Locale, ms: number): string {
  const seconds = (value: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  return ms < 100 ? `< ${seconds(0.1)} s` : `${seconds(ms / 1000)} s`;
}

/**
 * What the transcript shows when a tool call is opened: its input, how many results it had and the
 * error code, as indented JSON and only the ones it has. Plain text for a `<pre>`, which React escapes.
 */
export function toolDetails(call: Pick<TranscriptToolCall, "input" | "resultCount" | "code">): string | undefined {
  const details = {
    ...(call.input !== null && { input: call.input }),
    ...(call.resultCount !== null && { results: call.resultCount }),
    ...(call.code !== null && { error: call.code }),
  };
  return Object.keys(details).length === 0 ? undefined : JSON.stringify(details, null, 2);
}

/** Merges two lists that are each in time order into one; at the same instant, `first` comes first. */
export function mergeByTime<T extends { at: Date }>(first: readonly T[], second: readonly T[]): T[] {
  const merged: T[] = [];
  let i = 0;
  let j = 0;
  while (i < first.length || j < second.length) {
    const a = first[i];
    const b = second[j];
    if (a !== undefined && (b === undefined || a.at <= b.at)) {
      merged.push(a);
      i++;
    } else if (b !== undefined) {
      merged.push(b);
      j++;
    }
  }
  return merged;
}
