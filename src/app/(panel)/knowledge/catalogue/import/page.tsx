import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getCatalogue, getImport, type ImportPreview } from "@/cores/catalogue";
import { isUuid } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { CatalogueImportTemplate, type CatalogueImportTemplateProps } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../../_auth/access";
import { errorText } from "../../../_errors";
import { first, type SearchParams } from "../../../_params";
import { PanelShell } from "../../../_shell/PanelShell";
import { sectionTabs } from "../../_view";
import { CATALOGUE_PATH, catalogueHref, fileErrorParam, importHref, lineParam, problemParam } from "../_query";
import { applyImportAction, retryImportAction, reviewImportAction } from "./actions";
import { importState, importTexts } from "./_view";

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  return { title: dictionary(await getLocale()).catalogue.import.title };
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
    state = importState(preview, locale, m, {
      options: reviewImportAction.bind(null, bot.id, importId),
      apply: applyImportAction.bind(null, bot.id, importId),
      retry: retryImportAction.bind(null, bot.id, importId),
    });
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
