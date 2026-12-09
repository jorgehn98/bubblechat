import { TOOL_LIMITS, type McpServerSummary, type ToolSummary } from "@/cores/tools";
import type { Locale, Messages } from "@/platform/i18n";
import type { McpServerRow } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { mcpCodeText } from "./_form";

/** The server rows of the Agente tab, in the order the core lists them (oldest first). */
export function mcpRows(m: Messages, locale: Locale, botId: string, tools: readonly ToolSummary[]): McpServerRow[] {
  const t = m.tools.mcp.list;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return tools
    .filter((tool): tool is McpServerSummary => tool.kind === "mcp")
    .map((server) => ({
      id: server.id,
      prefix: server.prefix,
      summary: `${server.host} · ${server.protocolVersion === null ? t.notListed : fill(t.protocol, { version: server.protocolVersion })}`,
      state: serverState(server),
      changedCount: server.changedCount,
      tools: fill(t.toolsActive, { active: String(server.enabledCount), total: String(server.toolCount) }),
      error:
        server.lastErrorCode === null
          ? undefined
          : fill(t.lastError, { error: mcpCodeText(server.lastErrorCode, m), date: server.lastErrorAt === null ? "" : when.format(server.lastErrorAt) }),
      href: `/bots/${botId}/mcp/${server.id}`,
    }));
}

/**
 * A server that is off is just off, whatever else it carries (its error line stays). On, the tools waiting for the
 * admin's approval come first: they are the thing to act on; then the last error.
 */
function serverState(server: McpServerSummary): McpServerRow["state"] {
  if (!server.enabled) return "off";
  if (server.changedCount > 0) return "changed";
  return server.lastErrorCode === null ? "active" : "error";
}

/** Whether the bot can still get another server. */
export const canAddServer = (tools: readonly ToolSummary[]): boolean => tools.filter((tool) => tool.kind === "mcp").length < TOOL_LIMITS.maxServers;
