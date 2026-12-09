import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, listBots } from "@/cores/bots";
import { getCatalogue, getRow, listRows, type CatalogueRow } from "@/cores/catalogue";
import { InvalidCursorError, type Page } from "@/platform/db";
import { isUuid, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../_auth/access";
import { errorText } from "../../_errors";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { CatalogueScreen } from "./CatalogueScreen";
import { deleteRowAction, saveColumnsAction, saveRowAction, setAgentAction } from "./actions";
import { CATALOGUE_PATH, IMPORT_PATH, PAGE_SIZE, catalogueHref, cursorParam, problemParam, rowParam, searchParam } from "./_query";

/** The bots a client user can switch between; the core's page limit. */
const BOTS_LIMIT = 100;

/**
 * One page of rows. A cursor that does not decode (edited, or from another search) starts again
 * from the first page and is not echoed back.
 */
async function loadRows(scope: Scope, botId: string, search: string | undefined, cursor: string | undefined) {
  const read = (at: string | undefined): Promise<Page<CatalogueRow>> => listRows(scope, { botId, search, cursor: at, limit: PAGE_SIZE });
  try {
    return { page: await read(cursor), cursor };
  } catch (error) {
    if (!(error instanceof InvalidCursorError)) throw error;
    return { page: await read(undefined), cursor: undefined };
  }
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

  // A row of another bot, an unknown one and a deleted one are all missing.
  let editing: CatalogueRow | undefined;
  if (query.row !== undefined && query.row !== "new") {
    editing = (await getRow(scope, query.row)) ?? undefined;
    if (editing === undefined || editing.botId !== bot.id) notFound();
  }
  // Before the first import there are no columns to fill in.
  const editorOpen = catalogue.columns.length > 0 && query.row !== undefined;

  const number = new Intl.NumberFormat(locale);
  const list = { bot: bot.id, q: query.q };
  const here = { ...list, cursor };
  const doneKey = first(params.done);
  const problem = problemParam(first(params.problem));
  const notice =
    doneKey !== undefined && Object.hasOwn(c.saved, doneKey)
      ? ({ tone: "success", text: c.saved[doneKey as keyof typeof c.saved] } as const)
      : problem !== undefined
        ? ({ tone: "danger", text: errorText(m, problem) } as const)
        : undefined;

  const rows = plural(locale, c.rows, catalogue.rowCount);
  const columnCount = plural(locale, c.columnCount, catalogue.columns.length);
  const visible = catalogue.columns.filter((column) => column.agentVisible).length;
  const date = catalogue.lastImportAt === null ? undefined : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(catalogue.lastImportAt);

  return (
    <PanelShell signed={signed} section={admin ? "bots" : "knowledge"} path={catalogueHref({ ...here, row: editorOpen ? query.row : undefined })}>
      <CatalogueScreen
        key={[catalogue.version, bot.id, query.q, cursor, editorOpen ? query.row : "", doneKey, problem].join("|")}
        header={{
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
        search={{ action: CATALOGUE_PATH, name: "q", value: query.q, hidden: { bot: bot.id }, clearHref: catalogueHref({ bot: bot.id }) }}
        meta={date === undefined ? undefined : fill(c.meta, { date })}
        pagination={
          cursor || page.nextCursor
            ? {
                status: fill(c.pageStatus, { count: number.format(page.items.length), total: number.format(page.total) }),
                // Cursors only go forward: back is the first page of the search.
                previous: cursor ? catalogueHref(list) : undefined,
                next: page.nextCursor ? catalogueHref({ ...list, cursor: page.nextCursor }) : undefined,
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
    </PanelShell>
  );
}
