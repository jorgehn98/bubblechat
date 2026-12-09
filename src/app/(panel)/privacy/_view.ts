import type { ErasureReport, SubjectSearch } from "@/crosscut/privacy";
import type { Locale, Messages } from "@/platform/i18n";
import type { Candidate, ErasureView, PrivacyResults } from "@/ui/templates/privacy/PrivacyTemplate";

/** The names the table shows for the bots and clients of the candidates; an id with no name is unknown. */
export type SubjectNames = { bots: ReadonlyMap<string, string>; clients: ReadonlyMap<string, string> };

const when = (locale: Locale, date: Date) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);

/** The candidates of a search as the template's rows: names, dates and reasons as text, and where to check each one. */
export function resultsView(search: SubjectSearch, names: SubjectNames, locale: Locale, t: Messages["privacy"]["results"], unknown: string): PrivacyResults {
  // A name that could not be read is said so: an empty cell would leave the row without a name for a screen reader.
  const named = (botId: string, clientId: string) => ({ bot: names.bots.get(botId) ?? unknown, client: names.clients.get(clientId) ?? unknown });
  const leads = search.leads.map(
    (lead): Candidate => ({
      id: lead.id,
      ...named(lead.botId, lead.clientId),
      date: when(locale, lead.createdAt),
      reasons: lead.reasons.map((reason) => t.reasons[reason]),
      href: `/contacts/${lead.id}`,
    }),
  );
  const conversations = search.conversations.map(
    (conversation): Candidate => ({
      id: conversation.id,
      ...named(conversation.botId, conversation.clientId),
      date: conversation.lastMessageAt === null ? undefined : when(locale, conversation.lastMessageAt),
      reasons: conversation.reasons.map((reason) => t.reasons[reason]),
      href: `/conversations/${conversation.id}`,
    }),
  );
  return { leads, conversations, truncated: search.truncated };
}

/** What an erasure did and what it left, as the report shows it: the dates and the tools as lists in the panel's language. */
export function reportView(report: ErasureReport, locale: Locale): ErasureView {
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const calls = new Map<string, number>();
  for (const call of report.outside.externalToolCalls) calls.set(call.name, (calls.get(call.name) ?? 0) + 1);
  const dates = report.outside.deliveredLeads.map((lead) => when(locale, lead.deliveredAt));
  return {
    erased: report.erased,
    delivered: list.format(dates),
    possible: list.format(report.outside.possiblyDeliveredLeads.map((lead) => when(locale, lead.lastAttemptAt))),
    external: list.format([...calls].map(([name, count]) => `${name} (${count})`)),
  };
}
