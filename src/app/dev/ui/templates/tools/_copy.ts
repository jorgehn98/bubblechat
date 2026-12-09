// Gallery texts for the Agente tab's tools lists: the MCP servers card (the webhooks card uses the product
// dictionary's tools.list) and the state switcher. T33 moves the MCP texts to the dictionary.
import type { McpServersTexts } from "@/ui/templates/bot/AgentPanel";

import type { Lang } from "../../_copy";

export type ToolsGalleryCopy = {
  states: { label: string; list: string; empty: string };
  mcpServers: McpServersTexts;
  /** `{host}`, `{active}` and `{total}`. */
  mcpSummary: string;
  /** `{date}` and `{code}`: what failed the last refresh of a server's tools. */
  mcpError: string;
  /** `{since}`: the agent stopped offering the tools of a server that is down. */
  mcpDown: string;
};

const es: ToolsGalleryCopy = {
  states: { label: "Estados de la plantilla", list: "Con herramientas", empty: "Vacío" },
  mcpServers: {
    title: "Servidores MCP",
    meta: "Solo los cambia el admin",
    add: "Añadir servidor MCP",
    empty: "Este bot no tiene servidores MCP. Un servidor MCP le da al agente un conjunto de herramientas de otro sistema, que eliges una a una.",
    states: { active: "Activo", off: "Inactivo", error: "Con error", down: "Caído" },
  },
  mcpSummary: "{host} · {active} de {total} herramientas activas",
  mcpError: "Falló la última actualización ({date}): {code}",
  mcpDown: "El agente no ofrece sus herramientas desde las {since}: 3 fallos seguidos.",
};

const en: ToolsGalleryCopy = {
  states: { label: "Template states", list: "With tools", empty: "Empty" },
  mcpServers: {
    title: "MCP servers",
    meta: "Only the admin changes them",
    add: "Add MCP server",
    empty: "This bot has no MCP servers. An MCP server gives the agent a set of tools from another system, which you choose one by one.",
    states: { active: "Active", off: "Off", error: "With error", down: "Down" },
  },
  mcpSummary: "{host} · {active} of {total} tools active",
  mcpError: "The last refresh failed ({date}): {code}",
  mcpDown: "The agent has not offered its tools since {since}: 3 failures in a row.",
};

export const copy: Record<Lang, ToolsGalleryCopy> = { es, en };
