import type { TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";

import type { Lang } from "../../_copy";
import { appearances } from "../_sample-b";

/** The 09:15 conversation: content stays in the visitor's language. */
export const conversation = {
  title: "Necesito un panel para un hueco rectangular de 620 x 300",
  appearance: appearances[0],
  notices: {
    aiNotice: "Estás hablando con un asistente de IA.",
    privacy:
      "Lumbre Norte S.L. (muestra) trata tus mensajes para atender tu consulta. Más información en la política de privacidad.",
  },
  usage: { model: "anthropic/claude-haiku-5-5", tokens: { es: "4.812 / 618", en: "4,812 / 618" }, cost: { es: "0,034 €", en: "€0.034" } },
};

/** The panel's one-line summary of each tool call, which the page builds with `toolSummary`; the client sees only this. */
export const toolSummaries: Record<Lang, { t1: string; t2: string }> = {
  es: { t1: "Buscó en el catálogo: “panel 620 x 300”", t2: "No pudo usar una herramienta externa" },
  en: { t1: "Searched the catalogue: “panel 620 x 300”", t2: "Could not use an external tool" },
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
    { kind: "message", id: "m2", from: "visitor", text: "Necesito un panel para un hueco rectangular de 620 x 300", time: "09:15" },
    {
      kind: "tool",
      id: "t1",
      summary: summaries.t1,
      name: "search_catalogue",
      duration: "1,4 s",
      ok: true,
      details: '{\n  "input": {\n    "query": "panel 620 x 300"\n  },\n  "results": 0\n}',
    },
    {
      kind: "message",
      id: "m3",
      from: "assistant",
      text: "No encuentro paneles de catálogo para un hueco de 620 x 300 mm. Los más cercanos son estos:\n\n| Referencia | Medida (mm) | Acabado | Stock | Precio |\n|---|:---:|---|--:|--:|\n| `PN-600-B` | 600 x 300 | blanco | 12 | 24,90 € |\n| `PN-625-N` | 625 x 312 | **negro** | 0 | 27,50 € |\n\n¿Quieres que te pase con el equipo para un corte a medida?",
      time: "09:16",
    },
    { kind: "message", id: "m4", from: "visitor", text: "Sí, por favor. Es para una obra la semana que viene.", time: "09:17" },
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
      text: "No he podido registrar tu solicitud ahora mismo. Te paso con el equipo: escríbenos a obra@example.com.",
      time: "09:18",
    },
  ];
}
