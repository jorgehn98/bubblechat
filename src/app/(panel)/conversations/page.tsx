import { getLocale } from "@/app/_chrome/chrome";
import {
  ConversationsStoreError,
  listConversations,
  type ConversationSummary,
} from "@/cores/conversations";
import { usageByConversation, type ConversationUsage } from "@/cores/models";
import { InvalidCursorError, safeErrorCode, type Page } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { readAnalyses, resolutionTexts } from "./_analysis";
import { appearanceOptions, botOptions, loadNames } from "./_labels";
import { conversationRows } from "./_rows";
import { conversationsHref, costText, dayParam, idParam, type ListQuery } from "./_view";

const PAGE_SIZE = 25;

/** The cursor, cut to the length the core accepts; the core decodes it. */
const clamp = (value: string | undefined, max: number): string | undefined => value?.trim().slice(0, max) || undefined;

type Loaded = { page: Page<ConversationSummary>; query: ListQuery };

/**
 * One page of the list. A cursor that does not decode (edited, or from another filter)
 * starts again from the first page, and is not echoed back. Null when the read failed,
 * which the page shows as its error state; only the error's code is logged.
 */
async function load(scope: Scope, requested: ListQuery): Promise<Loaded | null> {
  const read = async (query: ListQuery): Promise<Loaded> => ({
    page: await listConversations(scope, {
      botId: query.bot,
      appearanceId: query.appearance,
      from: query.from,
      to: query.to,
      cursor: query.cursor,
      limit: PAGE_SIZE,
    }),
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
    // The store failing, or an input the page already validated that the core still rejects.
    if (error instanceof ConversationsStoreError || error instanceof InvalidInputError) {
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

export default async function ConversationsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const requested: ListQuery = {
    // A client user has no bot filter in the form; its scope is enforced by the core in any case.
    bot: admin ? idParam(first(params.bot)) : undefined,
    appearance: idParam(first(params.appearance)),
    from: dayParam(first(params.from)),
    to: dayParam(first(params.to)),
    cursor: clamp(first(params.cursor), 512),
  };

  const [loaded, names, locale] = await Promise.all([load(scope, requested), loadNames(scope), getLocale()]);
  const m = dictionary(locale);
  const c = m.conversations;
  const query = loaded?.query ?? requested;
  const filters = { bot: query.bot, appearance: query.appearance, from: query.from, to: query.to };
  const filtered = Object.values(filters).some(Boolean);
  const path = conversationsHref(query);
  const items = loaded?.page.items ?? [];
  const ids = items.map((item) => item.id);
  const [usage, analyses] = await Promise.all([
    admin && ids.length > 0 ? usageOf(scope, ids) : new Map<string, ConversationUsage>(),
    // One read for the whole page, never one per row.
    readAnalyses(scope, ids),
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

  return (
    <PanelShell signed={signed} section="conversations" path={path}>
      <ConversationsListTemplate
        rows={rows}
        showCost={admin}
        error={loaded === null ? { retryHref: path } : undefined}
        filterAction="/conversations"
        filters={{
          bot: admin ? { options: botOptions(names, { all: c.allBots, unknown: c.unknownBot, locale }, query.bot), value: query.bot ?? "" } : undefined,
          appearance: {
            options: appearanceOptions(names, { all: c.allAppearances, unknown: c.unknownAppearance, locale }, query.bot, query.appearance),
            value: query.appearance ?? "",
          },
          from: query.from,
          to: query.to,
        }}
        pagination={
          page && (query.cursor || page.nextCursor)
            ? {
                label: c.pages.label,
                status: fill(c.pages.status, { count: number.format(rows.length), total: number.format(total) }),
                previous: { label: c.pages.previous, href: query.cursor ? firstPageHref : undefined },
                next: { label: c.pages.next, href: page.nextCursor ? conversationsHref({ ...filters, cursor: page.nextCursor }) : undefined },
              }
            : undefined
        }
        emptyAction={filtered ? { href: "/conversations", label: c.clearFilters } : undefined}
        texts={{
          ...c.list,
          list: { ...c.list.list, ...resolutionTexts(c.analysis), flagged: c.analysis.flagged },
          listMeta: page ? plural(locale, c.count, total) : undefined,
          empty: filtered ? c.noResults : c.list.empty,
        }}
      />
    </PanelShell>
  );
}
