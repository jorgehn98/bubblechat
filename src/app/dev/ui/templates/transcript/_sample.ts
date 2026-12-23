import type { TranscriptCall, TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";

import type { Lang } from "../../_copy";
import { appearances } from "../_sample-b";

/** The 09:15 conversation: content stays in the visitor's language. */
export const conversation = {
  title: "Necesito un portabultos para una rueda de 16 pulgadas",
  appearance: appearances[0],
  notices: {
    aiNotice: "Estás hablando con un asistente de IA.",
    privacy:
      "Ciclos Alameda S.L. (muestra) trata tus mensajes para atender tu consulta. Más información en la política de privacidad.",
  },
  usage: {
    model: "anthropic/claude-haiku-5-5",
    tokens: { es: "4.812 / 618", en: "4,812 / 618" },
    // The instance-currency estimate and, under it, the USD credits OpenRouter charged (1,0832 USD per EUR).
    cost: { es: "0,034 €", en: "€0.034" },
    credits: { es: "0,0368 USD en créditos", en: "0.0368 USD in credits" },
  },
};

/**
 * The admin's model calls of the 09:15 conversation, as the page builds them with `callRows`: the answering provider
 * and each cost in USD credits. The last one's cost is not known yet.
 */
export const modelCalls: Record<Lang, TranscriptCall[]> = {
  es: [
    { id: "0", time: "9 dic 2026, 9:15 UTC", purpose: "Respuesta", model: "anthropic/claude-haiku-5-5", provider: "Anthropic", tokens: "1.904 / 212", cost: "0,0121 US$", outcome: { label: "Completa", tone: "ok" } },
    { id: "1", time: "9 dic 2026, 9:15 UTC", purpose: "Embeddings", model: "qwen/qwen3-embedding-8b", provider: "Wafer", tokens: "38 / 0", cost: "0,000002 US$", outcome: { label: "Completa", tone: "ok" } },
    { id: "2", time: "9 dic 2026, 9:16 UTC", purpose: "Respuesta", model: "anthropic/claude-haiku-5-5", provider: "Anthropic", tokens: "2.870 / 406", cost: "0,0247 US$", outcome: { label: "Completa", tone: "ok" } },
    { id: "3", time: "9 dic 2026, 9:17 UTC", purpose: "Respuesta", model: "anthropic/claude-haiku-5-5", provider: null, tokens: "0 / 0", cost: "Pendiente", outcome: { label: "Fallida", tone: "danger" } },
  ],
  en: [
    { id: "0", time: "Dec 9, 2026, 9:15 AM UTC", purpose: "Answer", model: "anthropic/claude-haiku-5-5", provider: "Anthropic", tokens: "1,904 / 212", cost: "$0.0121", outcome: { label: "Complete", tone: "ok" } },
    { id: "1", time: "Dec 9, 2026, 9:15 AM UTC", purpose: "Embeddings", model: "qwen/qwen3-embedding-8b", provider: "Wafer", tokens: "38 / 0", cost: "$0.000002", outcome: { label: "Complete", tone: "ok" } },
    { id: "2", time: "Dec 9, 2026, 9:16 AM UTC", purpose: "Answer", model: "anthropic/claude-haiku-5-5", provider: "Anthropic", tokens: "2,870 / 406", cost: "$0.0247", outcome: { label: "Complete", tone: "ok" } },
    { id: "3", time: "Dec 9, 2026, 9:17 AM UTC", purpose: "Answer", model: "anthropic/claude-haiku-5-5", provider: null, tokens: "0 / 0", cost: "Pending", outcome: { label: "Failed", tone: "danger" } },
  ],
};

/**
 * What the analysis said about the 09:15 conversation. The summary arrives in both panel languages; topics and
 * questions are content, so they stay in Spanish. The resolution and flag match the list's c-0915 row.
 */
export const analysis = {
  summary: {
    es: "La persona busca un portabultos para una rueda de 16 pulgadas. El catálogo no tiene esa medida y el bot propone los dos más cercanos. Pide que la llame el equipo, pero el registro del contacto falla y el bot le da un email.",
    en: "The visitor is looking for a rack for a 16-inch wheel. The catalogue has no such size and the bot offers the two closest ones. They ask the team to call them, but saving the contact fails and the bot gives them an email address.",
  },
  topics: ["Portabultos a medida", "Rueda de 16 pulgadas", "Contacto con el equipo"],
  unanswered: ["¿Tenéis portabultos para una rueda de 16 pulgadas?"],
  model: "deepseek/deepseek-v4.1-flash-1017",
  analyzedAt: { es: "hoy 09:48", en: "today 09:48" },
};

/** The panel's one-line summary of each tool call, which the page builds with `toolSummary`; the client sees only this. */
export const toolSummaries: Record<Lang, { t1: string; t2: string }> = {
  es: { t1: "Buscó en el catálogo: “portabultos 16 pulgadas”", t2: "No pudo usar una herramienta externa" },
  en: { t1: "Searched the catalogue: “portabultos 16 pulgadas”", t2: "Could not use an external tool" },
};

/** The thread of the sample conversation; a client user's tool rows have no internal name and no details. */
export function itemsFor(lang: Lang, admin: boolean): TranscriptItem[] {
  return full(toolSummaries[lang]).map((item) => {
    if (item.kind !== "tool" || admin) return item;
    const { name: _name, details: _details, ...visible } = item;
    return visible;
  });
}

/** The admin's thread, in Spanish. */
export const items: TranscriptItem[] = itemsFor("es", true);

function full(summaries: { t1: string; t2: string }): TranscriptItem[] {
  return [
    { kind: "message", id: "m1", from: "assistant", text: "Hola, soy Faro. ¿En qué te ayudo?", time: "09:15" },
    { kind: "message", id: "m2", from: "visitor", text: "Necesito un portabultos para una rueda de 16 pulgadas", time: "09:15" },
    {
      kind: "tool",
      id: "t1",
      summary: summaries.t1,
      name: "search_catalogue",
      duration: "1,4 s",
      ok: true,
      details: '{\n  "input": {\n    "query": "portabultos 16 pulgadas"\n  },\n  "results": 0\n}',
    },
    {
      kind: "message",
      id: "m3",
      from: "assistant",
      text: "No encuentro portabultos de catálogo para una rueda de 16 pulgadas. Los más cercanos son estos:\n\n| Referencia | Rueda (pulgadas) | Acabado | Stock | Precio |\n|---|:---:|---|--:|--:|\n| `PORT-ALU-20` | 20 | plata | 12 | 24,90 € |\n| `PORT-ALU-24` | 24 | **negro** | 0 | 27,50 € |\n\n¿Quieres que te pase con el equipo para un pedido especial?",
      time: "09:16",
    },
    { kind: "message", id: "m4", from: "visitor", text: "Sí, por favor. Es para un regalo la semana que viene.", time: "09:17" },
    { kind: "message", id: "m5", from: "assistant", text: "Antes de pedirte tus datos: los usaremos solo para contactarte sobre esta consulta.", time: "09:17" },
    {
      kind: "tool",
      id: "t2",
      summary: summaries.t2,
      name: "registrar_contacto",
      duration: "8,0 s",
      ok: false,
      details: '{\n  "error": "Tiempo máximo superado (8 s)",\n  "webhook": "n8n · contacto"\n}',
    },
    {
      kind: "message",
      id: "m6",
      from: "assistant",
      text: "No he podido registrar tu solicitud ahora mismo. Te paso con el equipo: escríbenos a tienda@example.com.",
      time: "09:18",
    },
  ];
}
