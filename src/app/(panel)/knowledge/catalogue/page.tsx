import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, listBots } from "@/cores/bots";
import { getCatalogue, getRow } from "@/cores/catalogue";
import { isUuid } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../_auth/access";
import { errorText } from "../../_errors";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { CatalogueFocus } from "./CatalogueFocus";
import { CatalogueScreen } from "./CatalogueScreen";
import { deleteRowAction, saveColumnsAction, saveRowAction, setAgentAction } from "./actions";
import { loadRows } from "./_rows";
import { sectionTabs } from "../_view";
import { CATALOGUE_PATH, IMPORT_PATH, catalogueHref, cursorParam, offsetParam, problemParam, rowParam, searchParam } from "./_query";

/** The bots a client user can switch between; the core's page limit. */
const BOTS_LIMIT = 100;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const [{ scope }, params] = await Promise.all([requireScope(), searchParams]);
  const section = dictionary(await getLocale()).knowledge.texts.sections.catalogue;
  // The h1 is the bot's name, which is also the bot page's: the section tells them apart.
  const requested = first(params.bot)?.trim();
  const bot = requested !== undefined && isUuid(requested) ? await getBot(scope, requested) : null;
  return { title: bot === null ? section : `${section} · ${bot.name}` };
}

/** Knowledge · Catálogo of a bot: the admin arrives from the bot's page, a client user picks among its bots. */
export default async function CataloguePage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const locale = await getLocale();
  const m = dictionary(locale);
  const c = m.catalogue;

  const requested = first(params.bot)?.trim() || undefined;
  // A malformed id is as missing as an unknown one.
  if (requested !== undefined && !isUuid(requested)) notFound();
  const bots = admin ? [] : (await listBots(scope, { limit: BOTS_LIMIT })).items;
  const botId = requested ?? bots[0]?.id;
  if (botId === undefined) {
    if (admin) redirect("/bots");
    return (
      <PanelShell signed={signed} section="knowledge" path={CATALOGUE_PATH}>
        <PageHeader title={c.title} />
        <Card title={c.title}>
          <EmptyState>{c.noBots}</EmptyState>
        </Card>
      </PanelShell>
    );
  }
  // A bot of another client, like an unknown one, is null.
  const bot = bots.find((b) => b.id === botId) ?? (await getBot(scope, botId));
  if (bot === null) notFound();

  const query = { bot: bot.id, q: searchParam(first(params.q)), cursor: cursorParam(first(params.cursor)), row: rowParam(first(params.row)) };
  const [catalogue, loaded] = await Promise.all([getCatalogue(scope, bot.id), loadRows(scope, bot.id, query.q, query.cursor)]);
  if (catalogue === null) notFound();
  const { page } = loaded;
  const cursor = loaded.cursor;
  // Rows before this page; without a cursor it is the first page, whatever the URL says.
  const offset = cursor === undefined ? 0 : offsetParam(first(params.offset));

  // A row of another bot, an unknown one and a deleted one are all missing.
  let editing: NonNullable<Awaited<ReturnType<typeof getRow>>> | undefined;
  if (query.row !== undefined && query.row !== "new") {
    editing = (await getRow(scope, query.row)) ?? undefined;
    if (editing === undefined || editing.botId !== bot.id) notFound();
  }
  // Before the first import there are no columns to fill in.
  const editorOpen = catalogue.columns.length > 0 && query.row !== undefined;

  const number = new Intl.NumberFormat(locale);
  const list = { bot: bot.id, q: query.q };
  const here = { ...list, cursor, offset };
  const doneKey = first(params.done);
  const problem = problemParam(first(params.problem));
  const notice =
    doneKey !== undefined && Object.hasOwn(c.saved, doneKey)
      ? ({ tone: "success", text: c.saved[doneKey as keyof typeof c.saved] } as const)
      : problem !== undefined
        ? ({ tone: "danger", text: errorText(m, problem) } as const)
        : undefined;

  const screen = [catalogue.version, bot.id, query.q, cursor, editorOpen ? query.row : "", doneKey, problem].join("|");
  const rows = plural(locale, c.rows, catalogue.rowCount);
  const columnCount = plural(locale, c.columnCount, catalogue.columns.length);
  const visible = catalogue.columns.filter((column) => column.agentVisible).length;
  const date = catalogue.lastImportAt === null ? undefined : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(catalogue.lastImportAt);

  return (
    <PanelShell signed={signed} section={admin ? "bots" : "knowledge"} path={catalogueHref({ ...here, row: editorOpen ? query.row : undefined })}>
      {/* Not keyed: it outlives the screen, which mounts again with every result and every row opened or closed. */}
      <CatalogueFocus screen={screen} editing={editorOpen ? query.row : undefined} saved={notice !== undefined}>
        <CatalogueScreen
          key={screen}
          header={{
            back: admin ? { href: `/bots/${bot.id}`, label: bot.name } : undefined,
            sections: sectionTabs(bot.id, m.knowledge.texts, "catalogue"),
            title: bot.name,
            subtitle: catalogue.columns.length === 0 && catalogue.rowCount === 0 ? c.emptySubtitle : fill(c.subtitle, { rows, columns: columnCount }),
            // A client user with several bots picks one; the admin arrives from the bot's page.
            bots: admin
              ? undefined
              : {
                  label: c.bot.label,
                  name: "bot",
                  options: bots.map((b) => ({ value: b.id, label: b.name })),
                  value: bot.id,
                  action: CATALOGUE_PATH,
                  submitLabel: c.bot.submit,
                },
          }}
          columns={catalogue.columns}
          refKey={catalogue.refKey ?? ""}
          rows={page.items.map((row) => ({ id: row.id, cells: row.values, href: catalogueHref({ ...here, row: row.id }) }))}
          similarToSearch={loaded.similar}
          search={{ action: CATALOGUE_PATH, name: "q", value: query.q, hidden: { bot: bot.id }, clearHref: catalogueHref({ bot: bot.id }) }}
          meta={date === undefined ? undefined : fill(c.meta, { date })}
          pagination={
            cursor || page.nextCursor
              ? {
                  status: fill(c.pageStatus, {
                    from: number.format(Math.min(offset + 1, page.total)),
                    to: number.format(Math.min(offset + page.items.length, page.total)),
                    total: number.format(page.total),
                  }),
                  // Cursors only go forward: back is the first page of the search.
                  previous: cursor ? catalogueHref(list) : undefined,
                  next: page.nextCursor ? catalogueHref({ ...list, cursor: page.nextCursor, offset: offset + page.items.length }) : undefined,
                }
              : undefined
          }
          links={{ import: `${IMPORT_PATH}?bot=${bot.id}`, addRow: catalogueHref({ ...here, row: "new" }) }}
          exportCsv={{ action: `${CATALOGUE_PATH}/export`, hidden: { bot: bot.id } }}
          openColumns={first(params.columns) !== undefined}
          saveColumns={saveColumnsAction.bind(null, bot.id, catalogueHref(here))}
          saveRow={saveRowAction.bind(null, bot.id, editing?.id, catalogueHref(list))}
          editor={
            editorOpen
              ? {
                  rowId: editing?.id,
                  contentHash: editing?.contentHash,
                  values: editing?.values ?? {},
                  deleteAction: editing === undefined ? undefined : deleteRowAction.bind(null, bot.id, editing.id, catalogueHref(list)),
                  cancelHref: catalogueHref(here),
                }
              : undefined
          }
          notice={notice}
          canEditAgent={admin}
          agent={
            admin
              ? {
                  enabled: catalogue.agentEnabled,
                  description:
                    catalogue.rowCount === 0
                      ? c.agentEmpty
                      : fill(c.agentDescription, { rows, visible: number.format(visible), columns: columnCount }),
                  action: setAgentAction.bind(null, bot.id, catalogueHref(here)),
                }
              : undefined
          }
          texts={c.texts}
        />
      </CatalogueFocus>
    </PanelShell>
  );
}
