import type { UnansweredTexts } from "@/ui/templates/unanswered/UnansweredTemplate";

import type { Lang } from "../../_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    client: "Cliente",
    admin: "Admin",
    loading: "Cargando",
    empty: "Vacía",
    error: "Error",
    "analytics-off": "Analítica apagada · cliente",
    "admin-analytics-off": "Analítica apagada · admin",
  },
  title: "Preguntas sin respuesta",
  subtitle: (month: string) => `${month} · Faro`,
  back: "Faro",
  listMeta: "5 preguntas",
  emptyAction: "Ver el conocimiento de Faro",
  bots: { label: "Bot" },
  texts: {
    listTitle: "Preguntas del mes",
    note: "Son las que Faro no supo responder. «Añadir al conocimiento» abre un texto con la pregunta ya escrita: la respuesta la escribes tú.",
    filter: { label: "Elegir el mes", month: "Mes", apply: "Ver" },
    columns: { question: "Pregunta", conversations: "Conversaciones", lastAsked: "Última vez", actions: "Acciones" },
    missing: "Sin dato",
    open: "Ver una conversación",
    add: "Añadir al conocimiento",
    empty: "No hay preguntas sin respuesta este mes. Cuando Faro no sepa responder algo, la pregunta aparecerá aquí con las veces que se ha repetido.",
    error: "No se pudieron cargar las preguntas a las 10:44.",
    errorLast: "No se pudieron cargar las preguntas a las 10:44. Se muestra el último dato bueno, de las 10:30.",
    retry: "Reintentar",
    off: "El análisis de las conversaciones está apagado, así que no hay preguntas que listar.",
    offSettings: "Encenderlo en Ajustes · Analítica",
  } satisfies UnansweredTexts,
};

const en: typeof es = {
  states: {
    label: "Template states",
    client: "Client",
    admin: "Admin",
    loading: "Loading",
    empty: "Empty",
    error: "Error",
    "analytics-off": "Analytics off · client",
    "admin-analytics-off": "Analytics off · admin",
  },
  title: "Unanswered questions",
  subtitle: (month: string) => `${month} · Faro`,
  back: "Faro",
  listMeta: "5 questions",
  emptyAction: "See Faro's knowledge",
  bots: { label: "Bot" },
  texts: {
    listTitle: "Questions this month",
    note: "These are the ones Faro could not answer. “Add to knowledge” opens a text with the question already written: you write the answer.",
    filter: { label: "Choose the month", month: "Month", apply: "View" },
    columns: { question: "Question", conversations: "Conversations", lastAsked: "Last asked", actions: "Actions" },
    missing: "No data",
    open: "See a conversation",
    add: "Add to knowledge",
    empty: "No unanswered questions this month. When Faro cannot answer something, the question shows up here with how many times it was asked.",
    error: "The questions could not be loaded at 10:44.",
    errorLast: "The questions could not be loaded at 10:44. Showing the last good data, from 10:30.",
    retry: "Retry",
    off: "Conversation analysis is switched off, so there are no questions to list.",
    offSettings: "Switch it on in Settings · Analytics",
  },
};

export const copy: Record<Lang, typeof es> = { es, en };
