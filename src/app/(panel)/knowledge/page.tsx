import type { Metadata } from "next";
import { redirect, notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, listBots, type Bot } from "@/cores/bots";
import { getOverview, KNOWLEDGE_LIMITS, searchModels } from "@/cores/knowledge";
import { MODELS_CATALOGUE_URL, providersPageUrl } from "@/cores/models";
import { isUuid, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { readAnalyses } from "../conversations/_analysis";
import { errorText } from "../_errors";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { questionText } from "../unanswered/_view";
import { agentAction, addAnswerAction, addTextAction, deleteDocumentAction, embeddingAction, rerankAction, retryDocumentAction } from "./actions";
import { AutoRefresh } from "./AutoRefresh";
import { readDocuments } from "./_documents";
import { KnowledgeScreen, type SearchModelsSetup } from "./KnowledgeScreen";
import { addErrorFromQuery, canRetry, documentsHref, failedFinding, isWorking, rowView, uploadUrl, usageText } from "./_view";

/** The most bots a client's picker lists. */
const BOTS = 100;

/**
 * The question that "Añadir al conocimiento" points at by conversation and position, to start the text form with.
 * Undefined unless it is one of this bot that the scope can read: the page then looks as usual.
 */
async function askedQuestion(scope: Scope, botId: string, conversationId: string | undefined, n: string | undefined): Promise<string | undefined> {
  if (conversationId === undefined || !isUuid(conversationId) || n === undefined || !/^\d{1,2}$/.test(n)) return undefined;
  const analysis = (await readAnalyses(scope, [conversationId]))?.get(conversationId.toLowerCase());
  if (analysis?.botId !== botId) return undefined;
  return questionText(analysis.unanswered[Number(n)] ?? "") || undefined;
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const [{ scope }, params] = await Promise.all([requireScope(), searchParams]);
  const k = dictionary(await getLocale()).knowledge;
  // The admin's h1 is the bot's name, which is also the bot page's: the section tells the two tabs apart.
  const requested = first(params.bot);
  const bot = scope.kind === "admin" && requested !== undefined && isUuid(requested) ? await getBot(scope, requested) : null;
  return { title: bot === null ? k.title : `${k.title} · ${bot.name}` };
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
  const bots = admin ? [] : (await listBots(scope, { limit: BOTS })).items;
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

  const [documents, overview, question, searchSetup] = await Promise.all([
    readDocuments(scope, bot.id),
    getOverview(scope, bot.id),
    askedQuestion(scope, bot.id, first(params.question), first(params.n)),
    // The agent's configuration is the admin's alone (BOT-D2): a client user's page never reads it.
    scope.kind === "admin" ? searchModels(scope, bot.id) : null,
  ]);
  if (overview === null) notFound();
  const models: SearchModelsSetup | undefined =
    searchSetup === null
      ? undefined
      : {
          modelsUrl: MODELS_CATALOGUE_URL,
          providersUrls: {
            embedding: providersPageUrl(searchSetup.embeddingModel),
            ...(searchSetup.rerankModel === null ? {} : { rerank: providersPageUrl(searchSetup.rerankModel) }),
          },
          texts: k.models.texts,
          embedding: {
            values: { model: searchSetup.embeddingModel, provider: searchSetup.embeddingProvider ?? "", providerMode: searchSetup.embeddingProviderOnly ? "only" : "prefer" },
            action: embeddingAction.bind(null, bot.id),
          },
          rerank: {
            values: {
              enabled: searchSetup.rerankEnabled,
              model: searchSetup.rerankModel ?? "",
              provider: searchSetup.rerankProvider ?? "",
              providerMode: searchSetup.rerankProviderOnly ? "only" : "prefer",
            },
            action: rerankAction.bind(null, bot.id),
          },
        };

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
          retryAction: canRetry(d) ? retryDocumentAction.bind(null, d.id) : undefined,
          deleteAction: deleteDocumentAction.bind(null, d.id),
        }))}
        usage={usageText(locale, overview, k)}
        failed={failedFinding(locale, overview.failed, documents, k)}
        outdated={overview.outdated > 0 ? plural(locale, k.outdated, overview.outdated) : undefined}
        add={{
          uploadUrl: uploadUrl(bot.id),
          limits: { text: KNOWLEDGE_LIMITS.textChars },
          error: fileError,
          openKey: fileError !== undefined ? "file-error" : question !== undefined ? "question" : undefined,
          // The person writes the answer under the question; nothing is stored until they save.
          ...(question !== undefined && { initialMode: "text" as const, values: { name: question, text: `${question}\n\n` } }),
        }}
        textAction={question === undefined ? addTextAction.bind(null, bot.id) : addAnswerAction.bind(null, bot.id, question)}
        canEditAgent={admin}
        agent={admin ? { enabled: overview.agentEnabled, inUse: overview.inUse, action: agentAction.bind(null, bot.id) } : undefined}
        models={models}
        // Started from a question, a taken name is refused instead of replacing that document, and the help says so.
        texts={{
          ...k.texts,
          changes: k.changes,
          ...(question !== undefined && { add: { ...k.texts.add, name: { ...k.texts.add.name, help: k.answer.nameHelp } } }),
        }}
      />
      <AutoRefresh active={isWorking(documents)} />
    </PanelShell>
  );
}
