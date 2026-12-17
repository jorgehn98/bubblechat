import type { TranscriptAnalysisTexts } from "@/ui/templates/transcript/AnalysisCard";
import type { TranscriptTexts } from "@/ui/templates/transcript/TranscriptTemplate";

import type { Lang } from "../../_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    admin: "Admin",
    client: "Cliente",
    pending: "Análisis pendiente",
    failed: "Análisis fallido",
    "off-admin": "Analítica apagada · admin",
    "off-client": "Analítica apagada · cliente",
  },
  analysis: {
    title: "Análisis",
    labels: {
      intent: "Intención",
      topics: "Temas",
      sentiment: "Sentimiento",
      resolution: "Resolución",
      flag: "Marca",
      unanswered: "Preguntas sin respuesta",
      analyzedAt: "Analizada",
      model: "Modelo del análisis",
    },
    noUnanswered: "Ninguna",
    pending: "Todavía no está analizada: se analiza cuando lleva {minutes} minutos sin mensajes.",
    failed: "No se pudo analizar: {reason}.",
    failedNote: "Se vuelve a intentar sola, hasta tres veces.",
    off: "El análisis de las conversaciones está apagado.",
    offSettings: "Activarlo en Ajustes · Analítica",
  } satisfies TranscriptAnalysisTexts,
  failedReason: "el modelo no devolvió una respuesta válida",
  language: "Español",
  started: "Empezó hoy a las 09:15",
  counts: { messages: "8", toolCalls: "2" },
  texts: {
    status: { resolved: "Resuelta", unresolved: "Sin resolver" },
    unclear: "No está claro",
    back: "Conversaciones",
    thread: { title: "Conversación", meta: "8 mensajes · 2 herramientas", visitor: "Visitante", feedback: { helpful: "Útil", notHelpful: "No útil" } },
    system: { aiNotice: "IA", privacy: "Privacidad:" },
    tool: { ok: "Correcta", error: "Error", waiting: "Pendiente del aviso", interrupted: "Interrumpida", notSaved: "Sin guardar", details: "Detalles" },
    markdown: { table: "Tabla", newTab: "(se abre en otra pestaña)" },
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
  states: {
    label: "Template states",
    admin: "Admin",
    client: "Client",
    pending: "Analysis pending",
    failed: "Analysis failed",
    "off-admin": "Analytics off · admin",
    "off-client": "Analytics off · client",
  },
  analysis: {
    title: "Analysis",
    labels: {
      intent: "Intent",
      topics: "Topics",
      sentiment: "Sentiment",
      resolution: "Resolution",
      flag: "Flag",
      unanswered: "Unanswered questions",
      analyzedAt: "Analysed",
      model: "Analysis model",
    },
    noUnanswered: "None",
    pending: "Not analysed yet: it is analysed once it has had no messages for {minutes} minutes.",
    failed: "It could not be analysed: {reason}.",
    failedNote: "It retries on its own, up to three times.",
    off: "Conversation analysis is switched off.",
    offSettings: "Switch it on in Settings · Analytics",
  },
  failedReason: "the model did not return a valid answer",
  language: "Spanish",
  started: "Started today at 09:15",
  counts: { messages: "8", toolCalls: "2" },
  texts: {
    status: { resolved: "Resolved", unresolved: "Unresolved" },
    unclear: "Unclear",
    back: "Conversations",
    thread: { title: "Conversation", meta: "8 messages · 2 tools", visitor: "Visitor", feedback: { helpful: "Helpful", notHelpful: "Not helpful" } },
    system: { aiNotice: "AI", privacy: "Privacy:" },
    tool: { ok: "OK", error: "Error", waiting: "Waiting for the notice", interrupted: "Interrupted", notSaved: "Not saved", details: "Details" },
    markdown: { table: "Table", newTab: "(opens in a new tab)" },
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
