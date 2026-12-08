import type { TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";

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

export const items: TranscriptItem[] = [
  { kind: "message", id: "m1", from: "assistant", text: "Hola, soy Faro. ¿En qué te ayudo?", time: "09:15" },
  { kind: "message", id: "m2", from: "visitor", text: "Necesito un panel para un hueco rectangular de 620 x 300", time: "09:15" },
  {
    kind: "tool",
    id: "t1",
    name: "guia_de_cortes",
    duration: "1,4 s",
    ok: true,
    details: '{\n  "entrada": { "ancho_mm": 620, "alto_mm": 300 },\n  "resultado": { "referencias": [] }\n}',
  },
  {
    kind: "message",
    id: "m3",
    from: "assistant",
    text: "No encuentro paneles de catálogo para un hueco de 620 x 300 mm. ¿Quieres que te pase con el equipo para un corte a medida?",
    time: "09:16",
  },
  { kind: "message", id: "m4", from: "visitor", text: "Sí, por favor. Es para una obra la semana que viene.", time: "09:17" },
  { kind: "message", id: "m5", from: "assistant", text: "Antes de pedirte tus datos: los usaremos solo para contactarte sobre esta consulta.", time: "09:17" },
  {
    kind: "tool",
    id: "t2",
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
