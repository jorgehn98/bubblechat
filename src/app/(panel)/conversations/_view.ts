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

/**
 * The estimated cost of a conversation as money text, or undefined when it has none
 * (no usage recorded, or no cost known yet). The decimal text goes to Intl as it is,
 * so no float rounding touches it; a partial total reads "≥ …" through `atLeast`.
 */
export function costText(locale: Locale, usage: ConversationUsage | undefined, atLeast: string): string | undefined {
  if (usage?.costUsd == null) return undefined;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
  const text = money.format(usage.costUsd as `${number}`);
  return usage.costComplete ? text : fill(atLeast, { cost: text });
}
