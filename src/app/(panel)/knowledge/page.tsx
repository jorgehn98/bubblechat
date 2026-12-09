import { redirect, notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, listBots, type Bot } from "@/cores/bots";
import {
  getOverview,
  KNOWLEDGE_LIMITS,
  listDocuments,
  type DocumentSummary,
} from "@/cores/knowledge";
import { isUuid, type Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { errorText } from "../_errors";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { agentAction, addTextAction, deleteDocumentAction, retryDocumentAction } from "./actions";
import { AutoRefresh } from "./AutoRefresh";
import { KnowledgeScreen } from "./KnowledgeScreen";
import { addErrorFromQuery, documentsHref, failedFinding, isWorking, rowView, uploadUrl, usageText } from "./_view";

/** A page of the core's list. */
const PAGE = 100;

/**
 * Every document of the bot, page by page until there is no next cursor. A bot holds at most
 * KNOWLEDGE_LIMITS.documentsPerBot (200), so this is two pages; the cap only keeps a core that never
 * ends its pages from looping.
 */
const MAX_PAGES = Math.ceil(KNOWLEDGE_LIMITS.documentsPerBot / PAGE) + 2;

async function readDocuments(scope: Scope, botId: string): Promise<DocumentSummary[]> {
  const documents: DocumentSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await listDocuments(scope, { botId, limit: PAGE, cursor });
    documents.push(...read.items);
    if (read.nextCursor === null) break;
    cursor = read.nextCursor;
  }
  return documents;
}

export default async function KnowledgePage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const requested = first(params.bot);
  const locale = await getLocale();
  const m = dictionary(locale);
  const k = m.knowledge;

  // The admin arrives from a bot's tabs, so it always names the bot; a client user picks among its own.
  const bots = admin ? [] : (await listBots(scope, { limit: PAGE })).items;
  let bot: Bot | null;
  if (requested === undefined) {
    if (admin) redirect("/bots");
    bot = bots[0] ?? null;
  } else {
    // A malformed, unknown or another client's id is null, all the same.
    bot = isUuid(requested) ? await getBot(scope, requested) : null;
    if (bot === null) notFound();
  }

  if (bot === null) {
    return (
      <PanelShell signed={signed} section="knowledge" path="/knowledge">
        <PageHeader title={k.title} subtitle={k.subtitle.client} />
        <Card title={k.texts.listTitle}>
          <EmptyState>{k.noBots}</EmptyState>
        </Card>
      </PanelShell>
    );
  }

  const [documents, overview] = await Promise.all([readDocuments(scope, bot.id), getOverview(scope, bot.id)]);
  if (overview === null) notFound();

  const path = documentsHref(bot.id);
  const fileError = addErrorFromQuery(first(params.add), first(params.error), {
    generic: m.errors.generic,
    noFile: errorText(m, "required", "file"),
  });
  const options = bots.map((b) => ({ value: b.id, label: b.name }));
  // A client with more bots than the first page still sees the one it is on.
  if (!options.some((o) => o.value === bot.id)) options.unshift({ value: bot.id, label: bot.name });

  return (
    <PanelShell signed={signed} section="knowledge" path={path}>
      <KnowledgeScreen
        back={admin ? { href: `/bots/${bot.id}`, label: bot.name } : undefined}
        title={admin ? bot.name : k.title}
        subtitle={admin ? fill(k.subtitle.admin, { bot: bot.name }) : k.subtitle.client}
        bots={admin ? undefined : { label: k.bots.label, name: "bot", options, value: bot.id, action: "/knowledge", submitLabel: k.bots.submit }}
        sections={{ documents: path, catalogue: `/knowledge/catalogue?bot=${bot.id}` }}
        documents={documents.map((d) => ({
          ...rowView(locale, d, k),
          // A failed document, or one whose job was lost (stuck for hours), can be tried again.
          retryAction: d.status === "failed" || d.stale ? retryDocumentAction.bind(null, d.id) : undefined,
          deleteAction: deleteDocumentAction.bind(null, d.id),
        }))}
        usage={usageText(locale, overview, { documents: KNOWLEDGE_LIMITS.documentsPerBot, chunks: KNOWLEDGE_LIMITS.chunksPerBot }, k)}
        failed={failedFinding(locale, overview.failed, documents, k)}
        add={{
          uploadUrl: uploadUrl(bot.id),
          limits: { text: KNOWLEDGE_LIMITS.textChars },
          error: fileError,
          openKey: fileError === undefined ? undefined : "file-error",
        }}
        textAction={addTextAction.bind(null, bot.id)}
        canEditAgent={admin}
        agent={admin ? { enabled: overview.agentEnabled, inUse: overview.inUse, action: agentAction.bind(null, bot.id) } : undefined}
        texts={k.texts}
      />
      <AutoRefresh active={isWorking(documents)} />
    </PanelShell>
  );
}
