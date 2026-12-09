import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listAppearances } from "@/cores/appearances";
import { clientBreakdown, type ClientBreakdown } from "@/cores/billing";
import { getAgentSettings, getBot } from "@/cores/bots";
import { getCatalogue } from "@/cores/catalogue";
import { getClient } from "@/cores/clients";
import { ConversationsStoreError, listConversations, retentionFor, type ConversationSummary } from "@/cores/conversations";
import { getOverview } from "@/cores/knowledge";
import { getForm } from "@/cores/leads";
import { botSpendCap, MODELS_CATALOGUE_URL } from "@/cores/models";
import { listTools, TOOL_LIMITS } from "@/cores/tools";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import type { BuiltinTool } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { activityOf, conversationsLast30Days } from "../../_activity";
import { requireScope } from "../../_auth/access";
import { monthStart, utcDay } from "../../_billing/format";
import type { Names } from "../../conversations/_labels";
import { conversationRows } from "../../conversations/_rows";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { canAddServer, mcpRows } from "./mcp/_list";
import { webhookRows } from "./tools/_list";
import { botAgentAction } from "./actions";
import { botMonthCost } from "./_cost";
import { spendView } from "./_spend";
import { BotDetailScreen } from "./BotDetailScreen";
import { retentionAction } from "./retention-actions";
import { RetentionScreen } from "./RetentionScreen";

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

/** The month's breakdown of the bot's client, for the admin's summary; null when it could not be read. */
async function monthBreakdown(scope: Scope, clientId: string, month: string): Promise<ClientBreakdown | null> {
  try {
    return await clientBreakdown(scope, { clientId, month });
  } catch (error) {
    console.error(`Reading a bot's month cost failed: ${safeErrorCode(error)}`);
    return null;
  }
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
  const month = monthStart(utcDay());
  const [client, appearances, settings, leadForm, catalogue, knowledge, webhooks, spend, latest, recent, conversationRetention, monthCost, locale] = await Promise.all([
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
    summary ? latestConversations(scope, bot.id) : [],
    summary ? conversationsLast30Days(scope, { by: "appearance", botId: bot.id }) : null,
    tab === "settings" ? retentionFor(scope, bot.id) : null,
    // The AI cost is the admin's alone: a client user's page never reads it.
    admin && summary ? monthBreakdown(scope, bot.clientId, month) : undefined,
    getLocale(),
  ]);
  const m = dictionary(locale);
  const cost = monthCost === undefined ? undefined : botMonthCost(locale, m, { botId: bot.id, month, data: monthCost });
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
        // Findings and the analytics figures wait for a later task; the admin's month cost is the one figure today.
        kpis={cost?.kpis ?? []}
        recent={latest === null ? [] : conversationRows(latest, names, locale, m.conversations)}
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
                values: settings,
                modelsUrl: MODELS_CATALOGUE_URL,
                texts: { ...b.fields, ...b.agent, webhooks: m.tools.list, mcpServers: { ...m.tools.mcp.list, full: fill(m.tools.mcp.list.full, { max: String(TOOL_LIMITS.maxServers) }) } },
                tools: builtinTools,
                notice: deletedText === undefined ? undefined : { tone: "success", text: deletedText },
                webhooks: webhooks === null ? undefined : { items: webhookRows(m, locale, bot.id, webhooks), addHref: `${base}/tools/new` },
                mcpServers:
                  webhooks === null
                    ? undefined
                    : { items: mcpRows(m, locale, bot.id, webhooks), addHref: canAddServer(webhooks) ? `${base}/mcp/new` : undefined },
              }
        }
        settings={
          tab === "settings" && spend !== null
            ? {
                spend: { ...spendView(locale, m, spend), texts: m.bots.settings.spend },
                // Their card after ours, in the same stack: each saves on its own.
                after:
                  leadForm !== null && conversationRetention !== null ? (
                    <RetentionScreen
                      values={{ conversations: conversationRetention, contacts: leadForm.retentionMonths }}
                      texts={{ ...m.bots.settings.retention, kinds: m.bots.settings.retention.kinds }}
                      action={retentionAction.bind(null, bot.id)}
                    />
                  ) : undefined,
              }
            : undefined
        }
        texts={{
          status: d.status,
          appearancesLabel: d.appearancesLabel,
          tabsLabel: d.tabsLabel,
          tabs: d.tabs,
          kpis: { title: cost?.title ?? d.kpisTitle },
          recent: { ...d.recent, error: m.conversations.list.error, retry: m.conversations.list.retry },
          appearances: d.appearances,
          conversation: d.conversation,
        }}
        action={botAgentAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
