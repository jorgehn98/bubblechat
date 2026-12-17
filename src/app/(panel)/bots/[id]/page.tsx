import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listAppearances } from "@/cores/appearances";
import { clientBreakdown, type ClientBreakdown } from "@/cores/billing";
import { getAgentSettings, getBot, getFeedbackSetting } from "@/cores/bots";
import { getCatalogue } from "@/cores/catalogue";
import { getClient } from "@/cores/clients";
import { ConversationsStoreError, listConversations, retentionFor, type ConversationSummary } from "@/cores/conversations";
import { getOverview } from "@/cores/knowledge";
import { getForm } from "@/cores/leads";
import { botModelMetrics, botSpendCap, MODELS_CATALOGUE_URL, providersPageUrl, type BotModelMetrics } from "@/cores/models";
import { listTools } from "@/cores/tools";
import { botMetrics, botTimeSaved, type BotMetrics } from "@/crosscut/metrics";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";
import { dictionary, plural, VISITOR_LANGUAGES } from "@/platform/i18n";
import type { BuiltinTool } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { activityOf, conversationsLast30Days } from "../../_activity";
import { requireScope } from "../../_auth/access";
import { pickMonth, utcDay } from "../../_billing/format";
import { readAnalyses, readStatus, resolutionTexts } from "../../conversations/_analysis";
import type { Names } from "../../conversations/_labels";
import { conversationRows } from "../../conversations/_rows";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { mcpRows } from "./mcp/_list";
import { webhookRows } from "./tools/_list";
import { botAgentAction } from "./actions";
import { agentFormValues } from "./_agent-form";
import { botMonthCost } from "./_cost";
import { botInsightsBlock } from "./_insights";
import { languagesAction } from "./languages-actions";
import { LanguagesScreen } from "./LanguagesScreen";
import { spendView } from "./_spend";
import type { TimeSavedRead } from "./_time-saved";
import { BotDetailScreen } from "./BotDetailScreen";
import { retentionAction } from "./retention-actions";
import { RetentionScreen } from "./RetentionScreen";
import { feedbackAction } from "./feedback-actions";
import { FeedbackScreen } from "./FeedbackScreen";

/** How many conversations the summary lists; the rest are one click away. */
const RECENT = 5;

/** The bot's latest conversations; null when the read failed, which the card says instead of "none yet". */
async function latestConversations(scope: Scope, botId: string): Promise<ConversationSummary[] | null> {
  try {
    return (await listConversations(scope, { botId, limit: RECENT })).items;
  } catch (error) {
    if (error instanceof ConversationsStoreError || error instanceof InvalidInputError) {
      console.error(`Listing the latest conversations of a bot failed: ${safeErrorCode(error)}`);
      return null;
    }
    throw error;
  }
}

/** The bot's month for the summary; null when it could not be read, which the block says with a retry. */
async function monthMetrics(scope: Scope, botId: string, month: string): Promise<BotMetrics | null> {
  try {
    return await botMetrics(scope, { botId, month });
  } catch (error) {
    console.error(`Reading a bot's month figures failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/** The month's breakdown of the bot's client, for the admin's summary; null when it could not be read. */
async function monthBreakdown(scope: Scope, clientId: string, month: string): Promise<ClientBreakdown | null> {
  try {
    return await clientBreakdown(scope, { clientId, month });
  } catch (error) {
    console.error(`Reading a bot's month cost failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/** The month's model metrics, for the admin's summary; null when it could not be read: only its card says so. */
async function monthModelMetrics(scope: Scope, botId: string, month: string): Promise<BotModelMetrics | null> {
  try {
    return await botModelMetrics(scope, { botId, month });
  } catch (error) {
    console.error(`Reading a bot's model metrics failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/** The month's saved time by tool, for the admin's summary; null when it could not be read: only its table says so. */
async function monthTimeSaved(scope: Scope, botId: string, month: string): Promise<TimeSavedRead | null> {
  try {
    const [read, tools] = await Promise.all([botTimeSaved(scope, { botId, month }), listTools(scope, botId)]);
    return { month: read, tools };
  } catch (error) {
    console.error(`Reading a bot's saved time failed: ${safeErrorCode(error)}`);
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireScope(), params]);
  // Without the object the page answers 404. It must say so here too: a missing title in the streamed
  // metadata empties the 404's own.
  const bot = await getBot(scope, id);
  if (bot === null) notFound();
  return { title: bot.name };
}

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireScope();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { scope } = signed;
  // A malformed, unknown or another client's id is null, all the same.
  const bot = await getBot(scope, id);
  if (bot === null) notFound();
  const admin = scope.kind === "admin";
  // Only the admin has the Agente and Ajustes tabs: a client user asking for one gets the summary, and its data is never read.
  const requested = first(query.tab);
  const tab = admin && (requested === "agent" || requested === "settings") ? requested : "summary";
  const base = `/bots/${bot.id}`;
  // The summary also reads its latest conversations and each appearance's last-30-days count (one grouped
  // read); the Agente tab needs neither.
  const summary = tab === "summary";
  const today = utcDay();
  const requestedMonth = first(query.month);
  const locale = await getLocale();
  // Only the picker's months: anything else in `?month=` is the current one.
  const { month } = pickMonth(locale, requestedMonth, today);
  const latestRead = summary ? latestConversations(scope, bot.id) : Promise.resolve([]);
  const metricsRead = summary ? monthMetrics(scope, bot.id, month) : Promise.resolve(null);
  // Both are heavy month aggregates: queue them after the month figures, one after the other (MET-D5).
  const timeSavedRead = admin && summary ? metricsRead.then(() => monthTimeSaved(scope, bot.id, month)) : undefined;
  const modelMetricsRead = timeSavedRead === undefined ? undefined : timeSavedRead.then(() => monthModelMetrics(scope, bot.id, month));
  const [client, appearances, settings, leadForm, catalogue, knowledge, webhooks, spend, latest, analyses, recent, conversationRetention, feedbackSetting, monthCost, timeSaved, modelMetrics, metrics, status] = await Promise.all([
    getClient(scope, bot.clientId),
    listAppearances(scope, { botId: bot.id, limit: 100 }),
    tab === "agent" ? getAgentSettings(scope, bot.id) : null,
    // The contact form's summary for the tools card (Agente) and its retention (Ajustes), for the admin only.
    tab === "agent" || tab === "settings" ? getForm(scope, bot.id) : null,
    // Scoped, like the screen it links to: `agentStatus` is for the agent's turns only (CAT-D6).
    tab === "agent" ? getCatalogue(scope, bot.id) : null,
    // Scoped as well: the knowledge core's `agentStatus` is for the agent's turns only.
    tab === "agent" ? getOverview(scope, bot.id) : null,
    // The bot's webhooks and MCP servers: the admin's Agente tab alone, and `listTools` refuses any other scope.
    tab === "agent" ? listTools(scope, bot.id) : null,
    tab === "settings" ? botSpendCap(scope, bot.id) : null,
    latestRead,
    // One read for the listed conversations' pills, as soon as they are known.
    latestRead.then((items) => readAnalyses(scope, (items ?? []).map((item) => item.id))),
    summary ? conversationsLast30Days(scope, { by: "appearance", botId: bot.id }) : null,
    tab === "settings" ? retentionFor(scope, bot.id) : null,
    tab === "settings" ? getFeedbackSetting(scope, bot.id) : null,
    // The AI cost is the admin's alone: a client user's page never reads it.
    admin && summary ? monthBreakdown(scope, bot.clientId, month) : undefined,
    // It names the bot's tools, which a client user never sees: nor does its page read them. After the month's figures
    // and not beside them, like the minutes within those (MET-D5).
    timeSavedRead,
    modelMetricsRead,
    metricsRead,
    summary ? readStatus(scope) : null,
  ]);
  const m = dictionary(locale);
  const insights = summary
    ? botInsightsBlock({
        locale,
        m,
        admin,
        botId: bot.id,
        requestedMonth,
        today,
        appearances: appearances.items,
        metrics,
        status,
        cost: monthCost === undefined ? undefined : botMonthCost(locale, m, { botId: bot.id, data: monthCost }),
        timeSaved,
        modelMetrics: admin ? modelMetrics : undefined,
      })
    : undefined;
  // A tool's own screen is gone once it is deleted, so the tab it returns to says so. Only these two words count.
  const deleted = first(query.deleted);
  const deletedText = deleted === "webhook" ? m.tools.list.deleted : deleted === "mcp" ? m.tools.mcp.list.deleted : undefined;
  const b = m.bots;
  const d = b.detail;
  const figure = (appearanceId: string) => {
    const found = activityOf(recent, appearanceId);
    return found === null ? null : plural(locale, d.in30d, found);
  };
  const names: Names = { bots: new Map([[bot.id, bot]]), appearances: new Map(appearances.items.map((a) => [a.id, a])) };
  const c = m.catalogue;
  const builtinTools: BuiltinTool[] = [];
  if (knowledge !== null) {
    const t = m.knowledge.tool;
    // Documents that failed are said in both states: an admin whose only document failed has to see it here.
    const failed = knowledge.failed > 0 ? [fill(t.failed, { count: String(knowledge.failed) })] : [];
    const counts = fill(t.active, { documents: plural(locale, t.documents, knowledge.documents), chunks: plural(locale, m.knowledge.counts.chunks, knowledge.chunks) });
    builtinTools.push({
      key: "knowledge",
      state: !knowledge.agentEnabled ? "off" : knowledge.inUse ? "active" : "empty",
      reason: !knowledge.agentEnabled ? t.off : [knowledge.inUse ? counts : t.empty, ...failed].join(" · "),
      href: `/knowledge?bot=${bot.id}`,
    });
  }
  if (catalogue !== null) {
    const visible = catalogue.columns.filter((column) => column.agentVisible).length;
    builtinTools.push({
      key: "catalogue",
      state: !catalogue.agentEnabled ? "off" : catalogue.rowCount === 0 ? "empty" : "active",
      reason: !catalogue.agentEnabled
        ? c.agentOff
        : catalogue.rowCount === 0
          ? c.agentEmpty
          : fill(c.agentDescription, {
              rows: plural(locale, c.rows, catalogue.rowCount),
              visible: new Intl.NumberFormat(locale).format(visible),
              columns: plural(locale, c.columnCount, catalogue.columns.length),
            }),
      href: `/knowledge/catalogue?bot=${bot.id}`,
    });
  }
  if (leadForm !== null) {
    builtinTools.push({
      key: "leads",
      state: leadForm.enabled ? "active" : "off",
      reason: leadForm.enabled
        ? `${plural(locale, m.leads.tool.fields, leadForm.fields.length)} · ${leadForm.webhook.enabled ? m.leads.tool.webhookOn : m.leads.tool.webhookOff}`
        : m.leads.tool.off,
      href: `${base}/contact-form`,
    });
  }

  return (
    <PanelShell signed={signed} section="bots" path={tab === "summary" ? base : `${base}?tab=${tab}`}>
      <BotDetailScreen
        bot={{
          name: bot.name,
          status: bot.status,
          subtitle: fill(d.subtitle, { client: client?.name ?? "", appearances: plural(locale, d.appearancesCount, appearances.total) }),
        }}
        appearances={appearances.items.map((a) => ({
          id: a.id,
          name: a.name,
          domain: a.domains.length > 1 ? `${a.domains[0]} +${a.domains.length - 1}` : (a.domains[0] ?? ""),
          coat: a.accent,
          conversations30d: figure(a.id),
          href: `${base}/appearances/${a.id}`,
        }))}
        // The month block's figures stand in for the strip of KPIs.
        kpis={[]}
        insights={insights}
        recent={latest === null ? [] : conversationRows(latest, names, locale, m.conversations, undefined, analyses ?? undefined)}
        recentError={latest === null ? { retryHref: base } : undefined}
        tab={tab}
        links={{
          summary: base,
          agent: `${base}?tab=agent`,
          // The tab is the admin's: a client user's page has no link to it.
          settings: admin ? `${base}?tab=settings` : undefined,
          // The appearances live in the summary's card; the hash keeps the tab's link distinct.
          appearances: `${base}#appearances`,
          conversations: `/conversations?bot=${bot.id}`,
          knowledge: `/knowledge?bot=${bot.id}`,
          // The admin reads contacts per bot; a client user in its list, filtered to this bot.
          contacts: admin ? `${base}/contacts` : `/contacts?bot=${bot.id}`,
          newAppearance: admin ? `${base}/appearances/new` : undefined,
        }}
        canEditAgent={admin}
        agent={
          settings === null
            ? undefined
            : {
                values: agentFormValues(settings),
                versionsHref: `${base}/versions`,
                modelsUrl: MODELS_CATALOGUE_URL,
                providersUrl: providersPageUrl(settings.model),
                texts: { ...b.fields, ...b.agent, webhooks: m.tools.list, mcpServers: m.tools.mcp.list },
                tools: builtinTools,
                notice: deletedText === undefined ? undefined : { tone: "success", text: deletedText },
                webhooks: webhooks === null ? undefined : { items: webhookRows(m, locale, bot.id, webhooks), addHref: `${base}/tools/new` },
                mcpServers:
                  webhooks === null
                    ? undefined
                    : { items: mcpRows(m, locale, bot.id, webhooks), addHref: `${base}/mcp/new` },
              }
        }
        settings={
          tab === "settings" && spend !== null
            ? {
                spend: { ...spendView(locale, m, spend), texts: m.bots.settings.spend },
                // Their cards after ours, in the same stack: each saves on its own.
                after: (
                  <>
                    <LanguagesScreen
                      catalogue={VISITOR_LANGUAGES.map((code) => ({ code, label: m.common.visitorLanguages[code] }))}
                      values={{ languages: bot.languages, defaultLanguage: bot.defaultLanguage }}
                      texts={m.bots.settings.languages}
                      action={languagesAction.bind(null, bot.id)}
                    />
                    {leadForm !== null && conversationRetention !== null && (
                      <RetentionScreen
                        values={{ conversations: conversationRetention, contacts: leadForm.retentionMonths }}
                        texts={{ ...m.bots.settings.retention, kinds: m.bots.settings.retention.kinds }}
                        action={retentionAction.bind(null, bot.id)}
                      />
                    )}
                    {feedbackSetting !== null && (
                      <FeedbackScreen enabled={feedbackSetting.enabled} texts={m.bots.settings.feedback} action={feedbackAction.bind(null, bot.id)} />
                    )}
                  </>
                ),
              }
            : undefined
        }
        texts={{
          status: d.status,
          appearancesLabel: d.appearancesLabel,
          tabsLabel: d.tabsLabel,
          tabs: d.tabs,
          kpis: { title: d.kpisTitle },
          recent: { ...d.recent, error: m.conversations.list.error, retry: m.conversations.list.retry },
          appearances: d.appearances,
          conversation: { ...d.conversation, ...resolutionTexts(m.conversations.analysis), flagged: m.conversations.analysis.flagged },
        }}
        action={botAgentAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
