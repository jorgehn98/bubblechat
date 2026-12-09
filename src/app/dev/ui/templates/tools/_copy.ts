// Gallery texts for the Agente tab's tools lists that are the gallery's own: the state switcher and the sample rows'
// lines. The cards' texts are the product dictionary's (tools.list, tools.mcp.list).

import type { Lang } from "../../_copy";

export type ToolsGalleryCopy = {
  states: { label: string; list: string; empty: string };
  /** `{host}`, `{active}` and `{total}`. */
  mcpSummary: string;
  /** `{date}` and `{code}`: what failed the last refresh of a server's tools. */
  mcpError: string;
  /** `{since}`: the agent stopped offering the tools of a server that is down. */
  mcpDown: string;
};

const es: ToolsGalleryCopy = {
  states: { label: "Estados de la plantilla", list: "Con herramientas", empty: "Vacío" },
  mcpSummary: "{host} · {active} de {total} herramientas activas",
  mcpError: "Falló la última actualización ({date}): {code}",
  mcpDown: "El agente no ofrece sus herramientas desde las {since}: 3 fallos seguidos.",
};

const en: ToolsGalleryCopy = {
  states: { label: "Template states", list: "With tools", empty: "Empty" },
  mcpSummary: "{host} · {active} of {total} tools active",
  mcpError: "The last refresh failed ({date}): {code}",
  mcpDown: "The agent has not offered its tools since {since}: 3 failures in a row.",
};

export const copy: Record<Lang, ToolsGalleryCopy> = { es, en };
