import { TOOL_LIMITS, type McpServerSummary, type ToolSummary } from "@/cores/tools";
import type { Locale, Messages } from "@/platform/i18n";
import type { McpServerRow } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { mcpCodeText } from "./_form";

/**
 * The server rows of the Agente tab, in the order the core lists them (oldest first). The tools waiting for the admin's
 * approval (`changedCount`) are said in the summary: they are what to act on. The "down" state is the agent's switch,
 * which the core does not report to the panel, so a row is never "down" here.
 */
export function mcpRows(m: Messages, locale: Locale, botId: string, tools: readonly ToolSummary[]): McpServerRow[] {
  const t = m.tools.mcp.list;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return tools
    .filter((tool): tool is McpServerSummary => tool.kind === "mcp")
    .map((server) => ({
      id: server.id,
      name: server.prefix,
      summary: [
        server.host,
        server.protocolVersion === null ? t.notListed : fill(t.toolsActive, { active: String(server.enabledCount), total: String(server.toolCount) }),
        ...(server.changedCount > 0 ? [fill(t.review, { count: String(server.changedCount) })] : []),
      ].join(" · "),
      state: !server.enabled ? "off" : server.lastErrorCode === null ? "active" : "error",
      error:
        server.lastErrorCode === null
          ? undefined
          : fill(t.lastError, { error: mcpCodeText(server.lastErrorCode, m), date: server.lastErrorAt === null ? "" : when.format(server.lastErrorAt) }),
      href: `/bots/${botId}/mcp/${server.id}`,
    }));
}

/** Whether the bot can still get another server. */
export const canAddServer = (tools: readonly ToolSummary[]): boolean => tools.filter((tool) => tool.kind === "mcp").length < TOOL_LIMITS.maxServers;
