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
import type { ConversationRow } from "@/ui/templates/conversations/ConversationList";
import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { appearanceLabel, botLabel } from "./_labels";
import { conversationsHref, costText, type ListQuery } from "./_view";

const PAGE_SIZE = 25;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A query value cut to what a valid one can be; the core rejects longer ones. */
const clamp = (value: string | undefined, max: number): string | undefined => value?.trim().slice(0, max) || undefined;

const day = (value: string | undefined) => (value !== undefined && DAY.test(value) ? value : undefined);

/** A select's options: "all", then the ids on this page and the selected one, until `bots` and `appearances` list their own. */
const options = (all: string, ids: string[], selected: string | undefined, label: (id: string) => string) => [
  { value: "", label: all },
  ...[...new Set([...ids, ...(selected ? [selected] : [])])].toSorted().map((value) => ({ value, label: label(value) })),
];

type Loaded = { page: Page<ConversationSummary>; query: ListQuery };

/**
 * One page of the list. A cursor that does not decode (edited, or from another filter)
 * starts again from the first page, and a date the core rejects is dropped from the
 * filters; neither is echoed back. Null when the store failed, which the page shows as
 * its error state.
 */
async function load(scope: Scope, requested: ListQuery): Promise<Loaded | null> {
  let query = requested;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const page = await listConversations(scope, {
        botId: query.bot,
        appearanceId: query.appearance,
        from: query.from,
        to: query.to,
        cursor: query.cursor,
        limit: PAGE_SIZE,
      });
      return { page, query };
    } catch (error) {
      if (error instanceof InvalidCursorError) query = { ...query, cursor: undefined };
      else if (error instanceof InvalidInputError) query = { ...query, from: undefined, to: undefined };
      else if (error instanceof ConversationsStoreError) {
        console.error(`Listing conversations failed: ${safeErrorCode(error)}`);
        return null;
      } else throw error;
    }
  }
  return null;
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
    bot: admin ? clamp(first(params.bot), 128) : undefined,
    appearance: clamp(first(params.appearance), 128),
    from: day(clamp(first(params.from), 10)),
    to: day(clamp(first(params.to), 10)),
    cursor: clamp(first(params.cursor), 512),
  };

  const [loaded, locale] = await Promise.all([load(scope, requested), getLocale()]);
  const m = dictionary(locale);
  const c = m.conversations;
  const query = loaded?.query ?? requested;
  const filters = { bot: query.bot, appearance: query.appearance, from: query.from, to: query.to };
  const filtered = Object.values(filters).some(Boolean);
  const path = conversationsHref(query);
  const items = loaded?.page.items ?? [];
  const usage = admin && items.length > 0 ? await usageOf(scope, items.map((item) => item.id)) : new Map<string, ConversationUsage>();

  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const number = new Intl.NumberFormat(locale);
  const rows: ConversationRow[] = items.map((item) => ({
    id: item.id,
    href: `/conversations/${item.id}`,
    time: when.format(item.lastMessageAt),
    dateTime: item.lastMessageAt.toISOString(),
    // Appearances have no coat of their own yet: the swatch stays neutral.
    appearance: { name: appearanceLabel(item.appearanceId), coat: "" },
    bot: botLabel(item.botId),
    question: item.question ?? c.noQuestion,
    answer: item.answer ?? undefined,
    messages: plural(locale, c.messages, item.messageCount),
    // A client user's rows never carry a cost.
    cost: admin ? costText(locale, usage.get(item.id), c.atLeast) : undefined,
  }));

  const botOptions = options(c.allBots, items.map((item) => item.botId), query.bot, botLabel);
  const appearanceOptions = options(c.allAppearances, items.map((item) => item.appearanceId), query.appearance, appearanceLabel);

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
          bot: admin ? { options: botOptions, value: query.bot ?? "" } : undefined,
          appearance: { options: appearanceOptions, value: query.appearance ?? "" },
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
        texts={{ ...c.list, listMeta: page ? plural(locale, c.count, total) : undefined, empty: filtered ? c.noResults : c.list.empty }}
      />
    </PanelShell>
  );
}
