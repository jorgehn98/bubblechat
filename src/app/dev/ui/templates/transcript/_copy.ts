import type { TranscriptTexts } from "@/ui/templates/transcript/TranscriptTemplate";

import type { Lang } from "../../_copy";

const es = {
  states: { label: "Estados de la plantilla", admin: "Admin", client: "Cliente" },
  language: "Español",
  started: "Empezó hoy a las 09:15",
  counts: { messages: "8", toolCalls: "2" },
  texts: {
    status: { resolved: "Resuelta", unresolved: "Sin resolver" },
    back: "Conversaciones",
    thread: { title: "Conversación", meta: "8 mensajes · 2 herramientas", visitor: "Visitante" },
    system: { aiNotice: "IA", privacy: "Privacidad:" },
    tool: { ok: "Correcta", error: "Error", details: "Detalles" },
    meta: {
      title: "Datos",
      bot: "Bot",
      appearance: "Apariencia",
      messages: "Mensajes",
      toolCalls: "Llamadas a herramientas",
      model: "Modelo",
      tokens: "Tokens (entrada / salida)",
      cost: "Coste",
      estimate: "Estimación",
    },
    remove: {
      trigger: "Borrar conversación",
      title: "¿Borrar esta conversación?",
      description:
        "Se borran sus 8 mensajes, las llamadas a herramientas y su análisis. Los registros de uso se conservan sin el contenido. No se puede deshacer.",
      confirm: "Borrar",
      cancel: "Cancelar",
    },
  } satisfies TranscriptTexts,
};

const en: typeof es = {
  states: { label: "Template states", admin: "Admin", client: "Client" },
  language: "Spanish",
  started: "Started today at 09:15",
  counts: { messages: "8", toolCalls: "2" },
  texts: {
    status: { resolved: "Resolved", unresolved: "Unresolved" },
    back: "Conversations",
    thread: { title: "Conversation", meta: "8 messages · 2 tools", visitor: "Visitor" },
    system: { aiNotice: "AI", privacy: "Privacy:" },
    tool: { ok: "OK", error: "Error", details: "Details" },
    meta: {
      title: "Details",
      bot: "Bot",
      appearance: "Appearance",
      messages: "Messages",
      toolCalls: "Tool calls",
      model: "Model",
      tokens: "Tokens (input / output)",
      cost: "Cost",
      estimate: "Estimate",
    },
    remove: {
      trigger: "Delete conversation",
      title: "Delete this conversation?",
      description:
        "Its 8 messages, tool calls and analysis are deleted. Usage records stay, without the content. This cannot be undone.",
      confirm: "Delete",
      cancel: "Cancel",
    },
  },
};

export const copy: Record<Lang, typeof es> = { es, en };
