// Sample data of the Ajustes template page. Fictional names only ("(muestra)"); every figure and date
// arrives preformatted per language, as the platform i18n will deliver it.
import { mcpExamples } from "@/app/(panel)/settings/mcp/_examples";
import type { McpTokenRow } from "@/ui/templates/settings/McpAccessTemplate";
import type { RailwayPriceRow, RailwayProjectRow, RailwayProjectTokenRow } from "@/ui/templates/settings/RailwaySettingsTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";

const nf = (lang: Lang, digits: number, n: number) =>
  new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);

export const billingValues = { currency: "EUR", openrouterFeePct: "5.50", defaultMonthlyFee: "80.00", defaultMarginPct: "15", taxes: "excluded" } as const;

/** The last ECB rate: 1,0832 USD per EUR, published on 7 December 2026. */
export function fx(lang: Lang) {
  return { rate: nf(lang, 4, 1.0832), date: lang === "es" ? "7 dic 2026" : "7 Dec 2026" };
}

export const WORKSPACE_ID = "ws_8Hk2q";

export function projects(lang: Lang): RailwayProjectRow[] {
  return [
    { id: "p-alameda", name: "ciclos-alameda-prod", services: ["web", "worker"], clients: [sample.client.name], deleted: false },
    {
      id: "p-shared",
      name: "herramientas-compartidas",
      services: ["api-citas", "cron-avisos", "mailer"],
      clients: ["Talleres Orbe (muestra)", sample.client.name],
      deleted: false,
    },
    { id: "p-ribera", name: "panaderia-ribera", services: ["web"], clients: ["Panadería Ribera (muestra)"], deleted: false },
    { id: "p-old", name: lang === "es" ? "pruebas-2025" : "tests-2025", services: [], clients: [], deleted: true },
  ];
}

/** Two project tokens, one of them failing: the error text arrives as the panel words it. */
export function projectTokens(lang: Lang, error: { text: string; code: string }): RailwayProjectTokenRow[] {
  return [
    { id: "p-alameda", name: "ciclos-alameda-prod", environmentId: "env_production", environmentName: "production", status: "connected", through: lang === "es" ? "11 dic 2026" : "11 Dec 2026", error: null },
    { id: "p-ribera", name: "panaderia-ribera", environmentId: "env_production", environmentName: null, status: "failed", through: lang === "es" ? "2 dic 2026" : "2 Dec 2026", error },
  ];
}

/** Railway's published Pro prices turned into the unit of each measure at nine fixed decimals. */
export function prices(lang: Lang, fromStart: string): RailwayPriceRow[] {
  const rows: Array<[string, string, string, number]> = [
    ["CPU_USAGE", "CPU", lang === "es" ? "vCPU·minuto" : "vCPU·minute", 20 / 43200],
    ["MEMORY_USAGE_GB", lang === "es" ? "Memoria" : "Memory", lang === "es" ? "GB·minuto" : "GB·minute", 10 / 43200],
    ["DISK_USAGE_GB", lang === "es" ? "Disco" : "Disk", lang === "es" ? "GB·minuto" : "GB·minute", 0.15 / 43200],
    ["BACKUP_USAGE_GB", lang === "es" ? "Copias" : "Backups", lang === "es" ? "GB·minuto" : "GB·minute", 0.15 / 43200],
    ["NETWORK_TX_GB", lang === "es" ? "Salida de red" : "Network egress", "GB", 0.05],
  ];
  return rows.map(([id, measurement, unit, price]) => ({ id, measurement, unit, price: nf(lang, 9, price), from: fromStart }));
}

export const EFFECTIVE_FROM: Record<Lang, string> = { es: "1 dic 2026", en: "1 Dec 2026" };
export const SYNCED: Record<Lang, { recent: string; failed: string; list: string }> = {
  es: { recent: "hace 12 min", failed: "ayer, 21:20", list: "hace 3 min" },
  en: { recent: "12 min ago", failed: "yesterday, 21:20", list: "3 min ago" },
};

export const MCP_ENDPOINT = "https://panel.example.com/api/mcp";

/** Visibly fake and of low entropy, so that no secret scanner takes it for a credential. */
export const MCP_SAMPLE = `bcmcp_${"demo".repeat(11)}`;

export const MCP_EXAMPLES = mcpExamples(MCP_ENDPOINT);

export function mcpTokens(lang: Lang): McpTokenRow[] {
  const es = lang === "es";
  const day = (esDay: string, enDay: string) => (es ? esDay : enDay);
  return [
    {
      id: "t-laptop",
      name: day("Claude Code del portátil", "Claude Code on the laptop"),
      prefix: "bcmcp_7fKd2m",
      personalData: false,
      created: day("2 dic 2026", "2 Dec 2026"),
      lastUsed: day("hace 12 min", "12 min ago"),
      expires: day("2 mar 2027", "2 Mar 2027"),
      status: "active",
    },
    {
      id: "t-report",
      name: day("Informe semanal (muestra)", "Weekly report (sample)"),
      prefix: "bcmcp_Qa9_tR",
      personalData: true,
      created: day("8 dic 2026", "8 Dec 2026"),
      lastUsed: null,
      expires: null,
      status: "active",
    },
    {
      id: "t-old",
      name: day("Portátil antiguo", "Old laptop"),
      prefix: "bcmcp_x2Lw-c",
      personalData: true,
      created: day("14 sept 2026", "14 Sept 2026"),
      lastUsed: day("3 nov 2026", "3 Nov 2026"),
      expires: null,
      status: "revoked",
    },
    {
      id: "t-trial",
      name: day("Prueba de un mes", "One-month trial"),
      prefix: "bcmcp_m9ZpHe",
      personalData: false,
      created: day("1 oct 2026", "1 Oct 2026"),
      lastUsed: day("28 oct 2026", "28 Oct 2026"),
      expires: day("31 oct 2026", "31 Oct 2026"),
      status: "expired",
    },
  ];
}

/** As many active tokens as the instance allows. */
export function mcpTokensAtLimit(lang: Lang): McpTokenRow[] {
  const [first] = mcpTokens(lang);
  return Array.from({ length: 10 }, (_, i) => ({ ...first!, id: `t-${i}`, name: `${first!.name} ${i + 1}` }));
}
