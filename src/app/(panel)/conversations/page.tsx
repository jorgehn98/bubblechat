import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { AnalyticsStoreError, listAnalyses, type Analysis } from "@/cores/analytics";
import {
  ConversationsStoreError,
  listConversations,
  type ConversationSummary,
} from "@/cores/conversations";
import { usageByConversation, type ConversationUsage } from "@/cores/models";
import { InvalidCursorError, safeErrorCode } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { ANALYTICS_SETTINGS_HREF, readAnalyses, readStatus, resolutionTexts } from "./_analysis";
import { appearanceOptions, botOptions, loadNames } from "./_labels";
import { conversationRows } from "./_rows";
import { conversationsHref, costText, dayParam, idParam, tabParam, type AnalysisTab, type ListQuery } from "./_view";

const PAGE_SIZE = 25;

/** The cursor, cut to the length the core accepts; the core decodes it. */
const clamp = (value: string | undefined, max: number): string | undefined => value?.trim().slice(0, max) || undefined;

type Rows = {
  items: ConversationSummary[];
  total: number;
  /** Of "Todas", whose total stops counting at a cap; the tabs' is exact. */
  totalCapped?: boolean;
  nextCursor: string | null;
  /** Of the tabs, which read them to find their conversations; "Todas" reads them after. */
  analyses?: Map<string, Analysis>;
};

const DAY_MS = 86_400_000;
// The tabs page by the moment each conversation was analysed, not by its last message, so their date filters name
// that window (`to` covers its whole day). Without dates it is the whole history: these are queues to review, and
// a recent window would hide what nobody has looked at.
const analysedFrom = (day: string | undefined): Date => new Date(day === undefined ? 0 : `${day}T00:00:00Z`);
const analysedTo = (day: string | undefined): Date =>
  day === undefined ? new Date("3000-01-01T00:00:00Z") : new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS);

/**
 * One page of a tab: the analyses that match, newest first, and one read of their conversations, kept in that
 * order. A conversation deleted meanwhile has no row.
 */
async function readTab(scope: Scope, tab: AnalysisTab, query: ListQuery): Promise<Rows> {
  const found = await listAnalyses(scope, {
    botId: query.bot,
    ...(tab === "unresolved" ? { resolution: "unresolved" } : { flagged: true }),
    from: analysedFrom(query.from),
    to: analysedTo(query.to),
    cursor: query.cursor,
    limit: PAGE_SIZE,
  });
  const ids = found.items.map((analysis) => analysis.conversationId);
  const listed = ids.length === 0 ? [] : (await listConversations(scope, { ids, limit: PAGE_SIZE })).items;
  const byId = new Map(listed.map((conversation) => [conversation.id, conversation]));
  return {
    items: ids.flatMap((id) => byId.get(id) ?? []),
    total: found.total,
    nextCursor: found.nextCursor,
    analyses: new Map(found.items.map((analysis) => [analysis.conversationId, analysis])),
  };
}

type Loaded = { page: Rows; query: ListQuery };

/**
 * One page of the list. A cursor that does not decode (edited, or issued to another user's scope)
 * starts again from the first page, and is not echoed back. Null when the read failed,
 * which the page shows as its error state; only the error's code is logged.
 */
async function load(scope: Scope, requested: ListQuery): Promise<Loaded | null> {
  const read = async (query: ListQuery): Promise<Loaded> => ({
    page:
      query.tab === undefined
        ? await listConversations(scope, {
            botId: query.bot,
            appearanceId: query.appearance,
            from: query.from,
            to: query.to,
            cursor: query.cursor,
            limit: PAGE_SIZE,
          })
        : await readTab(scope, query.tab, query),
    query,
  });
  try {
    try {
      return await read(requested);
    } catch (error) {
      if (!(error instanceof InvalidCursorError)) throw error;
      return await read({ ...requested, cursor: undefined });
    }
  } catch (error) {
    // A store failing, or an input the page already validated that a core still rejects.
    if (error instanceof ConversationsStoreError || error instanceof AnalyticsStoreError || error instanceof InvalidInputError) {
      console.error(`Listing conversations failed: ${safeErrorCode(error)}`);
      return null;
    }
    throw error;
  }
}

/** The admin's cost per conversation. A failure only loses the cost column's values. */
async function usageOf(scope: Scope, ids: string[]): Promise<Map<string, ConversationUsage>> {
  try {
    return await usageByConversation(scope, ids);
  } catch (error) {
    console.error(`Reading conversation usage failed: ${safeErrorCode(error)}`);
    return new Map();
  }
}

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  const m = dictionary(await getLocale());
  return { title: m.conversations.list.title };
}

export default async function ConversationsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const tab = tabParam(first(params.tab));
  const requested: ListQuery = {
    tab,
    // The cores enforce the scope: a client user's bot filter only narrows its own conversations.
    bot: idParam(first(params.bot)),
    // `listAnalyses` has no appearance filter, and filtering a page after reading it would cut it short: the tabs have none.
    appearance: tab === undefined ? idParam(first(params.appearance)) : undefined,
    from: dayParam(first(params.from)),
    to: dayParam(first(params.to)),
    cursor: clamp(first(params.cursor), 512),
  };

  const [loaded, names, locale] = await Promise.all([load(scope, requested), loadNames(scope), getLocale()]);
  const m = dictionary(locale);
  const c = m.conversations;
  const query = loaded?.query ?? requested;
  const filters = { tab, bot: query.bot, appearance: query.appearance, from: query.from, to: query.to };
  const filtered = [query.bot, query.appearance, query.from, query.to].some(Boolean);
  const path = conversationsHref(query);
  const items = loaded?.page.items ?? [];
  const ids = items.map((item) => item.id);
  const [usage, analyses, status] = await Promise.all([
    admin && ids.length > 0 ? usageOf(scope, ids) : new Map<string, ConversationUsage>(),
    // One read for the whole page, never one per row; a tab already has them.
    loaded?.page.analyses ?? readAnalyses(scope, ids),
    // Only an empty unfiltered tab needs to know whether analysis is off.
    tab !== undefined && !filtered && loaded !== null && ids.length === 0 ? readStatus(scope) : null,
  ]);

  const number = new Intl.NumberFormat(locale);
  // A client user's rows never carry a cost.
  const rows = conversationRows(
    items,
    names,
    locale,
    c,
    (id) => (admin ? costText(locale, usage.get(id), c) : undefined),
    analyses ?? undefined,
  );

  const page = loaded?.page;
  const total = page?.total ?? 0;
  const firstPageHref = conversationsHref(filters);

  const clear = filtered ? { href: conversationsHref({ tab }), label: c.clearFilters } : undefined;
  let empty = { text: filtered ? c.noResults : c.list.empty, action: clear };
  // A filtered tab that finds nothing offers to take the filters off, whatever the analysis's state.
  if (tab !== undefined && !filtered) {
    empty =
      status !== null && !status.enabled
        ? { text: c.tabs.off, action: admin ? { href: ANALYTICS_SETTINGS_HREF, label: c.analysis.card.offSettings } : undefined }
        : { text: c.tabs.empty[tab], action: { href: "/conversations", label: c.tabs.seeAll } };
  }
  // The tabs keep the bot and the dates; the appearance only belongs to "Todas".
  const tabHref = (key: AnalysisTab | undefined) =>
    conversationsHref({ tab: key, bot: query.bot, appearance: key === undefined ? query.appearance : undefined, from: query.from, to: query.to });

  return (
    <PanelShell signed={signed} section="conversations" path={path}>
      <ConversationsListTemplate
        rows={rows}
        showCost={admin}
        error={loaded === null ? { retryHref: path } : undefined}
        filterAction="/conversations"
        filters={{
          // A client user has no bot select until a link brings a bot (a bot's page), and then it can take it off.
          bot:
            admin || query.bot !== undefined
              ? { options: botOptions(names, { all: c.allBots, unknown: c.unknownBot, locale }, query.bot), value: query.bot ?? "" }
              : undefined,
          appearance:
            tab === undefined
              ? {
                  options: appearanceOptions(names, { all: c.allAppearances, unknown: c.unknownAppearance, locale }, query.bot, query.appearance),
                  value: query.appearance ?? "",
                }
              : undefined,
          hidden: tab === undefined ? undefined : { tab },
          dateNote: tab === undefined ? m.activity.filters.daysHelp : `${c.tabs.dateNote} ${m.activity.filters.daysHelp}`,
          from: query.from,
          to: query.to,
          status: ([undefined, "unresolved", "flagged"] as const).map((key) => ({
            key: key ?? "all",
            label: c.tabs[key ?? "all"],
            href: tabHref(key),
            current: key === tab,
          })),
        }}
        pagination={
          page && (query.cursor || page.nextCursor)
            ? {
                label: c.pages.label,
                status: fill(page.totalCapped ? c.pages.statusCapped : c.pages.status, { count: number.format(rows.length), total: number.format(total) }),
                previous: { label: c.pages.previous, href: query.cursor ? firstPageHref : undefined },
                next: { label: c.pages.next, href: page.nextCursor ? conversationsHref({ ...filters, cursor: page.nextCursor }) : undefined },
              }
            : undefined
        }
        emptyAction={empty.action}
        texts={{
          ...c.list,
          filters: { ...c.list.filters, status: c.tabs.label },
          list: { ...c.list.list, ...resolutionTexts(c.analysis), flagged: c.analysis.flagged },
          listMeta: page ? (page.totalCapped ? fill(c.countCapped, { count: number.format(total) }) : plural(locale, c.count, total)) : undefined,
          empty: empty.text,
        }}
      />
    </PanelShell>
  );
}
