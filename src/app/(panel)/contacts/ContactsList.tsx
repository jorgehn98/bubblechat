import { getLocale } from "@/app/_chrome/chrome";
import type { Bot } from "@/cores/bots";
import { listLeads, type Lead } from "@/cores/leads";
import { InvalidCursorError, type Page } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { ContactsListTemplate, type ContactRow } from "@/ui/templates/leads/ContactsListTemplate";

import { dateTimeFormat } from "../_dates";
import { appearanceOptions, botOptions } from "../conversations/_labels";
import { contactsHref, filterValues, filtersOf, type ContactsQuery } from "./_query";
import { clip, fieldsOf, mainColumns, namesOf } from "./_view";

const PAGE_SIZE = 25;
const EXPORT_PATH = "/contacts/export";

/** One page of leads. A cursor that does not decode (edited, or from another filter) starts from the first page. */
async function load(scope: Scope, query: ContactsQuery): Promise<{ page: Page<Lead>; cursor: string | undefined }> {
  const read = (cursor: string | undefined) => listLeads(scope, { ...filtersOf(query), cursor, limit: PAGE_SIZE });
  try {
    return { page: await read(query.cursor), cursor: query.cursor };
  } catch (error) {
    if (!(error instanceof InvalidCursorError)) throw error;
    return { page: await read(undefined), cursor: undefined };
  }
}

/**
 * The contacts list of the admin (one bot's, at `/bots/<id>/contacts`) and of a client user (all its
 * bots, at `/contacts`, with a bot select when it has several). The page checks who asks before it
 * renders this; the core scopes every read in any case.
 */
export async function ContactsList({ scope, bot, query }: { scope: Scope; bot?: Bot; query: ContactsQuery }) {
  const admin = scope.kind === "admin";
  const [locale, names] = await Promise.all([getLocale(), namesOf(scope, bot)]);
  const m = dictionary(locale);
  const l = m.leads.list;
  const c = m.conversations;
  // The admin's bot is the page's; a client user's comes from the URL and only counts when it is one of its own.
  const botId = bot?.id ?? (query.bot !== undefined && names.bots.has(query.bot) ? query.bot : undefined);
  const effective: ContactsQuery = { ...query, bot: botId };
  const { page, cursor } = await load(scope, effective);
  const forms = await fieldsOf(scope, [...new Set(page.items.map((lead) => lead.botId))]);
  const columns = mainColumns([...forms.values()], locale);

  const base = bot === undefined ? "/contacts" : `/bots/${bot.id}/contacts`;
  // The admin's URL already names the bot.
  const hrefQuery: ContactsQuery = admin ? { ...effective, bot: undefined } : effective;
  const when = dateTimeFormat(locale);
  const number = new Intl.NumberFormat(locale);
  const several = !admin && names.bots.size > 1;
  const filtered = Boolean((!admin && botId) || query.appearance || query.from || query.to || query.delivery);

  const rows: ContactRow[] = page.items.map((lead) => {
    const appearance = names.appearances.get(lead.appearanceId);
    // A column is one key over several bots' forms: what is a short field in one can be a long text in this lead's.
    const longTexts = new Set(forms.get(lead.botId)?.flatMap((field) => (field.long ? [field.key] : [])));
    return {
      id: lead.id,
      href: `/contacts/${lead.id}`,
      date: when.format(lead.createdAt),
      dateTime: lead.createdAt.toISOString(),
      bot: names.bots.get(lead.botId)?.name ?? c.unknownBot,
      appearance: { name: appearance?.name ?? c.unknownAppearance, coat: appearance?.accent ?? "" },
      email: lead.email,
      fields: Object.fromEntries(
        columns.map((column) => [column.key, longTexts.has(column.key) || !Object.hasOwn(lead.data, column.key) ? undefined : clip(lead.data[column.key])]),
      ),
      delivery: lead.delivery,
      // A client user's lead never carries the code (the core does not read it).
      deliveryError: admin ? (lead.lastErrorCode ?? undefined) : undefined,
      ...(lead.test && { test: c.test }),
    };
  });

  return (
    <ContactsListTemplate
      scope={scope.kind}
      rows={rows}
      columns={columns}
      filterAction={base}
      filters={{
        bot: several ? { options: botOptions(names, { all: c.allBots, unknown: c.unknownBot, locale }, botId), value: botId ?? "" } : undefined,
        appearance: {
          options: appearanceOptions(names, { all: c.allAppearances, unknown: c.unknownAppearance, locale }, botId, query.appearance),
          value: query.appearance ?? "",
        },
        from: query.from,
        to: query.to,
        delivery: query.delivery ?? "",
      }}
      filtered={filtered}
      clearFiltersHref={base}
      exportCsv={{ action: EXPORT_PATH, hidden: filterValues(effective) }}
      backHref={bot === undefined ? undefined : `/bots/${bot.id}`}
      emptyAction={bot === undefined ? undefined : { href: `/bots/${bot.id}/contact-form`, label: l.emptyAction }}
      pagination={
        cursor || page.nextCursor
          ? {
              label: l.pages.label,
              status: fill(l.pages.status, { count: number.format(rows.length), total: number.format(page.total) }),
              previous: { label: l.pages.previous, href: cursor ? contactsHref(base, { ...hrefQuery, cursor: undefined }) : undefined },
              next: { label: l.pages.next, href: page.nextCursor ? contactsHref(base, { ...hrefQuery, cursor: page.nextCursor }) : undefined },
            }
          : undefined
      }
      texts={{
        title: l.title,
        subtitle: fill(l.subtitle[scope.kind], { bot: bot?.name ?? "" }),
        back: bot?.name,
        export: l.export,
        listTitle: l.listTitle,
        listMeta: plural(locale, l.count, page.total),
        filters: { ...l.filters, daysHelp: m.activity.filters.daysHelp },
        columns: l.columns,
        delivery: m.leads.delivery,
        missing: l.missing,
        empty: l.empty,
        noResults: l.noResults,
        clearFilters: l.clearFilters,
      }}
    />
  );
}
