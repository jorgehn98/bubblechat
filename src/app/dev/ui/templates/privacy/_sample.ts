// Sample search results of the privacy page. Fictional people only: @example.com emails and
// reserved-looking phone numbers. Dates arrive preformatted per language, as the screen
// formats them with Intl in the panel's language; the reasons are the dictionary's own.
import type { Messages } from "@/platform/i18n";
import type { Candidate, PrivacyResults } from "@/ui/templates/privacy/PrivacyTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";
import { T } from "../_sample-b";

type ByLang = Record<Lang, string>;
type Reason = keyof Messages["privacy"]["results"]["reasons"];

const when = (es: string, en: string): ByLang => ({ es, en });

type Sample = { id: string; bot: string; client: string; date?: ByLang; reasons: Reason[] };

const otherClient = "Panadería Ribera (muestra)";

const leads: Sample[] = [
  { id: "led-1", bot: sample.bot, client: sample.client.name, date: when("8 dic 2026, 10:51 UTC", "Dec 8, 2026, 10:51 AM UTC"), reasons: ["email"] },
  { id: "led-2", bot: "Encargos", client: otherClient, date: when("2 dic 2026, 17:20 UTC", "Dec 2, 2026, 5:20 PM UTC"), reasons: ["email", "id"] },
];

const conversations: Sample[] = [
  { id: "cnv-1", bot: sample.bot, client: sample.client.name, date: when("8 dic 2026, 10:42 UTC", "Dec 8, 2026, 10:42 AM UTC"), reasons: ["email", "lead"] },
  { id: "cnv-2", bot: sample.bot, client: sample.client.name, date: when("3 dic 2026, 12:05 UTC", "Dec 3, 2026, 12:05 PM UTC"), reasons: ["email"] },
  { id: "cnv-3", bot: "Encargos", client: otherClient, date: when("2 dic 2026, 17:18 UTC", "Dec 2, 2026, 5:18 PM UTC"), reasons: ["conversation"] },
  // A conversation without messages has no date.
  { id: "cnv-4", bot: "Encargos", client: otherClient, reasons: ["lead"] },
];

const phoneLeads: Sample[] = [
  { id: "led-3", bot: sample.bot, client: sample.client.name, date: when("8 dic 2026, 10:51 UTC", "Dec 8, 2026, 10:51 AM UTC"), reasons: ["phone"] },
];
const phoneConversations: Sample[] = [
  { id: "cnv-5", bot: sample.bot, client: sample.client.name, date: when("8 dic 2026, 10:42 UTC", "Dec 8, 2026, 10:42 AM UTC"), reasons: ["phone", "lead"] },
];

const candidates = (lang: Lang, rows: Sample[], reasons: Messages["privacy"]["results"]["reasons"], page: string): Candidate[] =>
  rows.map((r) => ({
    id: r.id,
    bot: r.bot,
    client: r.client,
    date: r.date?.[lang],
    reasons: r.reasons.map((reason) => reasons[reason]),
    href: `${T}/${page}`,
  }));

export type ResultSet = "email" | "phone" | "truncated";

/** The candidates of a search, as the screen's view builds them from the core's answer. */
export function results(lang: Lang, set: ResultSet, reasons: Messages["privacy"]["results"]["reasons"]): PrivacyResults {
  const byPhone = set === "phone";
  return {
    leads: candidates(lang, byPhone ? phoneLeads : leads, reasons, "contact"),
    conversations: candidates(lang, byPhone ? phoneConversations : conversations, reasons, "transcript"),
    truncated: set === "truncated",
  };
}

export const searched = { email: "ana.garcia@example.com", phone: "600000101", invalid: "ana.garcia@" };
