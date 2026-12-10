import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getCatalogue, getImport, listImportLines, type ImportListKind, type ImportListPage, type ImportPreview } from "@/cores/catalogue";
import { InvalidInputError, isUuid } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { CatalogueImportTemplate, type CatalogueImportTemplateProps } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../../_auth/access";
import { errorText } from "../../../_errors";
import { first, type SearchParams } from "../../../_params";
import { PanelShell } from "../../../_shell/PanelShell";
import { sectionTabs } from "../../_view";
import { CATALOGUE_PATH, catalogueHref, cursorParam, fileErrorParam, importHref, lineParam, offsetParam, problemParam } from "../_query";
import { applyImportAction, retryImportAction, reviewImportAction } from "./actions";
import { defaultList, importState, importTexts, listParam, type ListsView } from "./_view";

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  return { title: dictionary(await getLocale()).catalogue.import.title };
}

/** A page of one list; a cursor the core refuses (a made-up URL) is the first page, and a list that is gone is an empty one. */
async function readPage(scope: Parameters<typeof listImportLines>[0], input: { botId: string; importId: string; kind: ImportListKind; cursor: string | undefined }): Promise<ImportListPage> {
  try {
    return (await listImportLines(scope, input)) ?? { kind: input.kind, items: [], next: null };
  } catch (error) {
    if (!(error instanceof InvalidInputError)) throw error;
    return (await listImportLines(scope, { ...input, cursor: undefined })) ?? { kind: input.kind, items: [], next: null };
  }
}

/** Importar CSV: the file step, then the preview of one prepared import and its result. */
export default async function ImportPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const botId = first(params.bot)?.trim();
  // Without a bot the catalogue page picks one (or says there is none).
  if (botId === undefined || botId === "") redirect(CATALOGUE_PATH);
  if (!isUuid(botId)) notFound();
  const [bot, catalogue, locale] = await Promise.all([getBot(scope, botId), getCatalogue(scope, botId), getLocale()]);
  if (bot === null || catalogue === null) notFound();
  const m = dictionary(locale);
  const c = m.catalogue;

  const importId = first(params.import)?.trim() || undefined;
  const problem = problemParam(first(params.problem));

  let preview: ImportPreview | null = null;
  let state: CatalogueImportTemplateProps["state"];
  if (importId === undefined) {
    const code = fileErrorParam(first(params.error));
    const line = lineParam(first(params.line));
    state = {
      step: "file",
      // The route takes the upload: a Server Action would cap it at 1 MB. The bot goes in the query, so the
      // route can answer an upload that is refused before its body with the right page.
      upload: { url: `/api/catalogue/import?${new URLSearchParams({ bot: bot.id })}` },
      error: code === undefined ? undefined : { code, line: line === undefined ? undefined : new Intl.NumberFormat(locale).format(line) },
    };
  } else {
    // A malformed id is an import that is gone.
    preview = isUuid(importId) ? await getImport(scope, { botId: bot.id, importId }) : null;
    let lists: ListsView | undefined;
    // The lines of a prepared import that is still current: a page of one list, in the order of the file.
    if (preview !== null && preview.status === "prepared" && preview.stale === null) {
      const kind = listParam(first(params.list)) ?? defaultList(preview);
      if (kind !== undefined) {
        const after = cursorParam(first(params.after));
        const offset = after === undefined ? 0 : offsetParam(first(params.offset));
        const page = await readPage(scope, { botId: bot.id, importId, kind, cursor: after });
        const href = (list: ImportListKind, at?: { cursor: string; offset: number }) => importHref({ bot: bot.id, importId, list, after: at?.cursor, offset: at?.offset });
        lists = { kind, page, offset, href };
      }
    }
    state = importState(
      preview,
      locale,
      m,
      {
        options: reviewImportAction.bind(null, bot.id, importId),
        apply: applyImportAction.bind(null, bot.id, importId),
        retry: retryImportAction.bind(null, bot.id, importId),
      },
      lists,
    );
  }

  return (
    <PanelShell signed={signed} section={signed.scope.kind === "admin" ? "bots" : "knowledge"} path={importHref({ bot: bot.id, importId })}>
      <CatalogueImportTemplate
        title={c.import.title}
        subtitle={fill(c.import.subtitle, { bot: bot.name, rows: plural(locale, c.rows, catalogue.rowCount) })}
        catalogueHref={catalogueHref({ bot: bot.id })}
        sections={sectionTabs(bot.id, m.knowledge.texts, "catalogue")}
        fileHref={importHref({ bot: bot.id })}
        state={state}
        notice={problem === undefined ? undefined : { tone: "danger", text: errorText(m, problem) }}
        texts={importTexts(m, locale, preview)}
      />
    </PanelShell>
  );
}
