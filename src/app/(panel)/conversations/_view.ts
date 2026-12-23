import { idSchema } from "@/platform/events/codes";
import type { Appearance, Language } from "@/cores/appearances";
import type { TranscriptToolCall } from "@/cores/conversations";
import type { ConversationCall, ConversationUsage } from "@/cores/models";
import type { Locale } from "@/platform/i18n";
import { formatMoney, type Currency } from "@/platform/money";
import { fill } from "@/ui/templates/fill";
import type { TranscriptCall, TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";

/** The tabs that list by what the analysis said; without one the list has every conversation. */
export type AnalysisTab = "unresolved" | "flagged";

export const tabParam = (value: string | undefined): AnalysisTab | undefined => (value === "unresolved" || value === "flagged" ? value : undefined);

/** The tab and filters a conversations URL carries: ids and dates, never text of a conversation. */
export type ListQuery = { tab?: AnalysisTab; bot?: string; appearance?: string; from?: string; to?: string; cursor?: string };

/** `/conversations` with the given query; empty values are left out of the URL. */
export function conversationsHref(query: ListQuery): string {
  const params = new URLSearchParams();
  for (const key of ["tab", "bot", "appearance", "from", "to", "cursor"] as const) {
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

type CostPatterns = { atLeast: string; below: string };

/**
 * A conversation's cost as money text, with up to six decimals so a small one does not read as free; a partial
 * total reads "≥ …" through `atLeast`. The decimal text goes to Intl as it is, so no float rounding touches it.
 */
export function smallMoneyText(locale: Locale, amount: string, currency: Currency, complete: boolean, patterns: CostPatterns): string {
  const money = (value: string) => formatMoney(value, currency, locale, { maxDecimals: 6 });
  const text = money(amount);
  if (!complete) return fill(patterns.atLeast, { cost: text });
  // A positive cost under half a millionth would read as free: say it is below the smallest amount shown.
  const rounded = !/[1-9]/.test(text) && /[1-9]/.test(amount);
  return rounded ? fill(patterns.below, { min: money("0.000001") }) : text;
}

/** The estimated USD cost of a conversation, or undefined when it has none (no usage recorded, or no cost known yet). */
export function costText(locale: Locale, usage: ConversationUsage | undefined, patterns: CostPatterns): string | undefined {
  if (usage?.costUsd == null) return undefined;
  return smallMoneyText(locale, usage.costUsd, "USD", usage.costComplete, patterns);
}

/** What `billing.toInstanceCurrency` answers. */
export type Converted = { kind: "ok"; amount: string; currency: Currency } | { kind: "no_rate"; currency: Currency };

/**
 * The admin's cost lines of a conversation: the cost in the instance currency with the USD credits under it. In a
 * USD instance, or when it could not be converted, the USD figure alone.
 */
export function usageCost(
  locale: Locale,
  usage: ConversationUsage,
  converted: Converted | undefined,
  texts: CostPatterns & { detail: { credits: string; noRate: string } },
): { cost: string; credits?: string } {
  const usd = costText(locale, usage, texts);
  if (usd === undefined) return { cost: "—" };
  if (converted === undefined || converted.currency === "USD") return { cost: usd };
  const credits = fill(texts.detail.credits, { amount: usd });
  if (converted.kind === "no_rate") return { cost: texts.detail.noRate, credits };
  return { cost: smallMoneyText(locale, converted.amount, converted.currency, usage.costComplete, texts), credits };
}

/** The words of the model-calls table that depend on the call: what it was for, how it ended and a cost not yet known. */
export type CallTexts = {
  purpose: Record<ConversationCall["purpose"], string>;
  outcome: Record<ConversationCall["outcome"], string>;
  costState: { pending: string; unavailable: string };
};

const OUTCOME_TONE = { started: "neutral", completed: "ok", aborted: "warn", failed: "danger" } as const;

/** A null count is unknown, not zero: a call cut before the provider answered spent an unknown amount. */
const tokenText = (number: Intl.NumberFormat, tokens: number | null) => (tokens === null ? "—" : number.format(tokens));

/**
 * The admin's rows for a conversation's model requests: the provider that answered and each cost in USD credits (the
 * currency OpenRouter bills in; the converted total is the one beside the table), or a word when it is not known yet.
 */
export function callRows(locale: Locale, calls: readonly ConversationCall[], texts: CallTexts & CostPatterns): TranscriptCall[] {
  const number = new Intl.NumberFormat(locale);
  const at = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return calls.map((call, index) => ({
    id: String(index),
    time: at.format(call.at),
    purpose: texts.purpose[call.purpose],
    model: call.model,
    provider: call.provider,
    tokens: call.inputTokens === null && call.outputTokens === null ? "—" : `${tokenText(number, call.inputTokens)} / ${tokenText(number, call.outputTokens)}`,
    cost: call.costUsd === null ? (call.costState === "known" ? "—" : texts.costState[call.costState]) : smallMoneyText(locale, call.costUsd, "USD", true, texts),
    outcome: { label: texts.outcome[call.outcome], tone: OUTCOME_TONE[call.outcome] },
  }));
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
): { aiNotice: string; privacy: string; lang?: Language } | undefined {
  const primary = language.split("-")[0]?.toLowerCase();
  const lang = (appearance.languages.find((l) => l === primary) ?? appearance.languages[0]) as Language | undefined;
  const texts = lang === undefined ? undefined : appearance.texts[lang];
  return texts && { aiNotice: texts.aiNotice, privacy: texts.privacy, lang };
}


/** A tool call's time in seconds with one decimal, in the panel's language ("1,2 s", "1.2 s"); under 100 ms it is "< 0,1 s". */
export function durationText(locale: Locale, ms: number): string {
  const seconds = (value: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  return ms < 100 ? `< ${seconds(0.1)} s` : `${seconds(ms / 1000)} s`;
}

/** Control and format characters (bidi overrides, zero-width marks...), except ZWNJ and ZWJ, which words of some scripts need; `keepWhitespace` also keeps the line breaks and tabs, never the byte order mark, which \s counts as one. */
export function withoutInvisible(text: string, keepWhitespace = false): string {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === "\u200C" || char === "\u200D" || (keepWhitespace && char !== "\uFEFF" && /\s/u.test(char)) ? char : ""));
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
  // JSON escapes the control characters below U+0020 but not the format ones: the bidi overrides would reorder what the admin reads.
  return Object.keys(details).length === 0 ? undefined : withoutInvisible(JSON.stringify(details, null, 2), true);
}

/** The panel's own words for a tool call, from `conversations.detail.tools`. */
export type ToolSummaryTexts = {
  /** "{action}: “{value}”" */
  withValue: string;
  searchKnowledge: { done: string; failed: string };
  searchCatalogue: { done: string; failed: string };
  getCatalogueItem: { done: string; failed: string };
  /** The same tool, asked for more than one reference. */
  getCatalogueItems: { done: string; failed: string };
  beginContact: { done: string; failed: string };
  /** `cancelled`: the turn ended under it, and the contact may have been saved. */
  saveContact: { done: string; notSaved: string; failed: string; cancelled: string };
  /**
   * `waiting`: the privacy notice had to be shown first. `notRetried`: it had not answered earlier in the turn.
   * `cancelled`: the turn ended under it, and the destination may have done it.
   */
  external: { done: string; failed: string; waiting: string; notRetried: string; cancelled: string };
};

const MAX_QUOTED_CHARS = 120;

/** A recorded value, trimmed and on one line, shortened with an ellipsis; undefined when it is not usable text. */
function quoted(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Line breaks become spaces first; then control and format characters go (the bidi overrides U+202A–U+202E and U+2066–U+2069 would reorder the line of the transcript).
  const text = withoutInvisible(value.replace(/\s+/g, " ")).replace(/ +/g, " ").trim();
  if (text === "") return undefined;
  // By code point, so a character made of two UTF-16 units is never cut in half.
  const chars = Array.from(text);
  return chars.length <= MAX_QUOTED_CHARS ? text : `${chars.slice(0, MAX_QUOTED_CHARS - 1).join("")}…`;
}

/**
 * One readable line for a tool call, for the client user: what was done, with the visitor's search text
 * when the agent recorded it, and never the tool's internal name or any JSON. A tool that is not a
 * built-in (an external webhook or MCP tool) reads as a generic external tool. Plain text: React escapes it.
 */
export function toolSummary(call: Pick<TranscriptToolCall, "name" | "status" | "code" | "input" | "resultCount">, texts: ToolSummaryTexts): string {
  const failed = call.status !== "ok";
  const input = (typeof call.input === "object" && call.input !== null ? call.input : {}) as Record<string, unknown>;
  const withValue = (line: { done: string; failed: string }, recorded?: unknown): string => {
    const action = failed ? line.failed : line.done;
    const value = quoted(recorded);
    return value === undefined ? action : fill(texts.withValue, { action, value });
  };
  switch (call.name) {
    case "search_knowledge":
      return withValue(texts.searchKnowledge, input.query);
    case "search_catalogue":
      return withValue(texts.searchCatalogue, input.query);
    case "get_catalogue_item": {
      // Calls recorded before 1.0.6 carry one `reference`.
      const recorded: unknown[] = Array.isArray(input.references) ? input.references : [input.reference];
      const references = recorded.filter((reference) => typeof reference === "string");
      return withValue(references.length > 1 ? texts.getCatalogueItems : texts.getCatalogueItem, references.join(", "));
    }
    case "begin_contact":
      return withValue(texts.beginContact);
    case "save_contact":
      // A save that did not store a contact (notice just shown, invalid field, limit) is not "saved", whatever the reason.
      if (call.code === "cancelled") return texts.saveContact.cancelled;
      return failed ? texts.saveContact.failed : call.resultCount === 1 ? texts.saveContact.done : texts.saveContact.notSaved;
    default:
      if (call.code === "notice_required") return texts.external.waiting;
      if (call.code === "not_retried") return texts.external.notRetried;
      if (call.code === "cancelled") return texts.external.cancelled;
      return withValue(texts.external);
  }
}

/**
 * The transcript row of a tool call. Only the admin's carries the internal name and the JSON details:
 * for a client user they are never built, so they cannot reach the page's HTML or its RSC payload.
 */
export function toolItem(
  call: Pick<TranscriptToolCall, "id" | "name" | "status" | "code" | "durationMs" | "input" | "resultCount">,
  options: { admin: boolean; locale: Locale; texts: ToolSummaryTexts },
): Extract<TranscriptItem, { kind: "tool" }> {
  const item = {
    kind: "tool" as const,
    id: call.id,
    summary: toolSummary(call, options.texts),
    duration: durationText(options.locale, call.durationMs),
    ok: call.status === "ok",
    // Recorded as an error because nothing ran, but it is how it is meant to work (AGT-D16).
    ...(call.code === "notice_required" && { waiting: true as const }),
    // Recorded as an error because no answer came back, but the destination may have done it (AGT-D8).
    ...(call.code === "cancelled" && { interrupted: true as const }),
    // The call ran without failing, but kept nothing (a refused field, the notice shown first, the limit): not "OK".
    ...(call.name === "save_contact" && call.status === "ok" && call.resultCount !== 1 && { notSaved: true as const }),
  };
  if (!options.admin) return item;
  const details = toolDetails(call);
  return { ...item, name: call.name, ...(details !== undefined && { details }) };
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
