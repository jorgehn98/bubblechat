import type { HttpToolSummary, ToolSummary } from "@/cores/tools";
import type { Locale, Messages } from "@/platform/i18n";
import type { WebhookToolRow } from "@/ui/templates/bot/AgentPanel";
import { fill } from "@/ui/templates/fill";

import { dateTimeFormat } from "../../../_dates";
import { callCodeText } from "./_form";

/**
 * The webhook rows of the Agente tab. A tool with a last error shows it, and is "with error" while it is
 * on: an off tool is just off, and its error line stays as the reason it may have been switched off.
 */
export function webhookRows(m: Messages, locale: Locale, botId: string, tools: readonly ToolSummary[]): WebhookToolRow[] {
  const when = dateTimeFormat(locale);
  // The MCP servers have their own rows (`mcpRows`).
  return tools.filter((tool): tool is HttpToolSummary => tool.kind === "http").map((tool) => ({
    id: tool.id,
    name: tool.name,
    summary: `${tool.method} · ${tool.host}`,
    state: !tool.enabled ? "off" : tool.lastErrorCode === null ? "active" : "error",
    error:
      tool.lastErrorCode === null
        ? undefined
        : fill(m.tools.list.lastError, {
            error: callCodeText(tool.lastErrorCode, m),
            date: tool.lastErrorAt === null ? "" : when.format(tool.lastErrorAt),
          }),
    href: `/bots/${botId}/tools/${tool.id}`,
  }));
}
