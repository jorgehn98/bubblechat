// Sample data of the Ajustes template page. Fictional names only ("(muestra)"); every figure and date
// arrives preformatted per language, as the platform i18n will deliver it.
import type { RailwayPriceRow, RailwayProjectRow } from "@/ui/templates/settings/RailwaySettingsTemplate";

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
    { id: "p-lumbre", name: "lumbre-norte-prod", services: ["web", "worker"], clients: [sample.client.name], deleted: false },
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

/** Railway's published Pro prices turned into the unit of each measure (stage-04 §3.3), at nine fixed decimals. */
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
