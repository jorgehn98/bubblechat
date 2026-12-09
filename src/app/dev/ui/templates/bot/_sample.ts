import type { BotSpendCap } from "@/cores/models";

import { appearances } from "../_sample-b";

export { appearances, faroConversations } from "../_sample-b";

/** Six appearances, to see the header with more than it can show. */
export const manyAppearances = [
  ...appearances,
  { id: "norte-tienda", name: "Lumbre Norte Tienda", domain: "tienda.lumbrenorte.example", coat: "#0f766e", conversations30d: 12 },
  { id: "norte-pro", name: "Lumbre Norte Profesionales", domain: "profesionales.lumbrenorte.example", coat: "#b45309", conversations30d: 5 },
  { id: "norte-blog", name: "Lumbre Norte Blog", domain: "blog.lumbrenorte.example", coat: "#4338ca", conversations30d: 2 },
] as const;

export const kpiValues: Array<{ value: number; unit?: string }> = [{ value: 14 }, { value: 79, unit: "%" }, { value: 2 }, { value: 23 }];

/** The gallery links nowhere real: the panel passes the models core's own URL. */
export const MODELS_URL = "https://example.com/models";

export const agentValues = {
  systemPrompt:
    "Eres Faro, el asistente de {{brand_name}}. Respondes en {{language}} a instaladores y particulares sobre iluminación LED: stock, precios sin IVA, manuales y cortes a medida.\n\nUsa las herramientas para consultar el catálogo (por ejemplo BOMB-E27-RGB-9W o TIRA-24V-IP65) y no inventes referencias. Si no sabes algo, ofrece pasar la consulta al equipo.",
  model: "deepseek/deepseek-v4.1-flash-1017",
  fallbackModels: ["qwen/qwen4-35b-a3b", "meta/muse-ember-1.1:free"],
  zdr: false,
};

/**
 * The Ajustes tab's spend card in each of its states, as the core's read returns it (decimal text), so the
 * gallery goes through the same formatting as the panel.
 */
export const spendStates = {
  "spend-none": { monthlyUsd: null, hourlyUsd: null, spentMonthUsd: "3.201200000000", spentHourUsd: "0.120000000000", pendingCalls: 0, state: "none" },
  "spend-ok": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "6.401200000000", spentHourUsd: "0.120000000000", pendingCalls: 0, state: "ok" },
  "spend-near": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "21.300000000000", spentHourUsd: "0.450000000000", pendingCalls: 0, state: "near" },
  "spend-reached": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "25.870000000000", spentHourUsd: "1.100000000000", pendingCalls: 0, state: "reached" },
  "spend-pending": { monthlyUsd: "12.5000", hourlyUsd: "1.2500", spentMonthUsd: "4.800000000000", spentHourUsd: "0.200000000000", pendingCalls: 3, state: "ok" },
} as const satisfies Record<string, BotSpendCap>;
