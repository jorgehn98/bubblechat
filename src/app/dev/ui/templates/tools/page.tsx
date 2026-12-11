import { dictionary, plural } from "@/platform/i18n";
import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";
import type { McpServerRow, WebhookToolRow } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { noop } from "../../_actions";
import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { count, sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { T } from "../_sample-b";
import { pickState, stateHref } from "../_state";
import { copy as botCopy } from "../bot/_copy";
import { agentValues, appearances, faroConversations, kpiValues, MODELS_URL, PROVIDERS_URL } from "../bot/_sample";
import { copy } from "./_copy";

/** The Agente tab is the admin's: there is no client view. */
const ROLE = "admin";
const STATES = ["list", "empty"] as const;

/**
 * The bot's Agente tab with its tools lists (BotDetailTemplate → AgentPanel): ?state=list (the built-in tools, three
 * webhooks active / off / with error and three MCP servers active / with error / down) | empty (no webhooks, no MCP servers).
 */
export default async function ToolsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/tools`);
  const b = botCopy[ctx.lang];
  const c = copy[ctx.lang];
  const m = dictionary(ctx.lang);
  const state = pickState(ctx, STATES);
  const empty = state === "empty";
  const date = ctx.lang === "es" ? "9 dic, 11:15" : "Dec 9, 11:15";
  const since = ctx.lang === "es" ? "11:20" : "11:20 AM";
  const href = (page: string, to: string) => stateHref(ctx, page, `${T}/${to}`);

  const webhooks: WebhookToolRow[] = [
    { id: "check_stock", name: "check_stock", summary: "POST · hooks.ciclosalameda.example", state: "active", href: href("saved", "webhook") },
    { id: "book_visit", name: "book_visit", summary: "POST · agenda.ciclosalameda.example", state: "off", href: href("saved", "webhook") },
    {
      id: "send_quote",
      name: "send_quote",
      summary: "GET · presupuestos.ciclosalameda.example",
      state: "error",
      error: fill(m.tools.list.lastError, { date, error: "http_502" }),
      href: href("test-error", "webhook"),
    },
  ];
  const mcpServers: McpServerRow[] = [
    {
      id: "alameda",
      name: "alameda",
      summary: fill(c.mcpSummary, { host: "mcp.ciclosalameda.example", active: "2", total: "7" }),
      state: "active",
      href: href("listed", "mcp-server"),
    },
    {
      id: "pedidos",
      name: "pedidos",
      summary: fill(c.mcpSummary, { host: "mcp.pedidos.example", active: "3", total: "5" }),
      state: "error",
      error: fill(c.mcpError, { date, code: "http_401" }),
      href: href("failed", "mcp-server"),
    },
    {
      id: "taller",
      name: "taller",
      summary: fill(c.mcpSummary, { host: "mcp.taller.example", active: "2", total: "4" }),
      state: "down",
      error: fill(c.mcpDown, { since }),
      href: href("down", "mcp-server"),
    },
  ];

  return (
    <ShellB
      ctx={ctx}
      role={ROLE}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <BotDetailTemplate
        bot={{ name: sample.bot, status: "active", subtitle: b.subtitle }}
        appearances={appearances.map((a) => ({
          ...a,
          conversations30d: plural(ctx.lang, dictionary(ctx.lang).bots.detail.in30d, a.conversations30d),
          href: stateHref(ctx, ROLE, `${T}/appearance`),
        }))}
        kpis={b.kpis.map((k, i) => {
          const { value, unit } = kpiValues[i]!;
          return { ...k, value: count(ctx.lang, value), unit, deltaTone: i === 2 ? "warn" : "neutral" };
        })}
        recent={faroConversations(ctx.lang).map((row) => ({ ...row, href: stateHref(ctx, ROLE, `${T}/transcript`), cost: undefined }))}
        tab="agent"
        links={{
          summary: stateHref(ctx, "admin", `${T}/bot`),
          agent: stateHref(ctx, state),
          appearances: stateHref(ctx, ROLE, `${T}/appearance`),
          conversations: stateHref(ctx, ROLE, `${T}/conversations`),
          knowledge: stateHref(ctx, "ready", `${T}/knowledge`),
          contacts: stateHref(ctx, ROLE, `${T}/contacts`),
          newAppearance: stateHref(ctx, "create", `${T}/appearance`),
        }}
        canEditAgent
        agent={{
          values: agentValues,
          modelsUrl: MODELS_URL,
          providersUrl: PROVIDERS_URL,
          action: noop,
          pauseAction: noop,
          resumeAction: noop,
          tools: [
            { key: "knowledge", state: "active", reason: b.toolReasons.knowledge, href: stateHref(ctx, "ready", `${T}/knowledge`) },
            { key: "catalogue", state: "empty", reason: b.toolReasons.catalogue, href: stateHref(ctx, undefined, `${T}/catalogue`) },
            { key: "leads", state: "off", reason: b.toolReasons.leads, href: stateHref(ctx, undefined, `${T}/lead-form`) },
          ],
          webhooks: { items: empty ? [] : webhooks, addHref: href("new", "webhook") },
          mcpServers: { items: empty ? [] : mcpServers, addHref: href("new", "mcp-server") },
          texts: { ...b.agent, webhooks: m.tools.list, mcpServers: m.tools.mcp.list },
        }}
        texts={b.texts}
      />
    </ShellB>
  );
}
