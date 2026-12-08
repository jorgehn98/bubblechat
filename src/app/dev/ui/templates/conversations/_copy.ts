import type { ConversationListTexts } from "@/ui/templates/conversations/ConversationList";
import type { ConversationsListTexts } from "@/ui/templates/conversations/ConversationsListTemplate";

import type { Lang } from "../../_copy";

export const listTextsEs: ConversationListTexts = {
  status: { resolved: "Resuelta", unresolved: "Sin resolver" },
  messages: (n) => (n === 1 ? "1 mensaje" : `${n} mensajes`),
  costLabel: "Estimación",
  missing: "Sin dato",
};

export const listTextsEn: ConversationListTexts = {
  status: { resolved: "Resolved", unresolved: "Unresolved" },
  messages: (n) => (n === 1 ? "1 message" : `${n} messages`),
  costLabel: "Estimate",
  missing: "No data",
};

const es = {
  states: {
    label: "Estados de la plantilla",
    admin: "Admin",
    client: "Cliente",
    empty: "Vacía",
    loading: "Cargando",
    error: "Error",
  },
  texts: {
    title: "Conversaciones",
    subtitle: "Últimos 30 días",
    listTitle: "Conversaciones",
    filters: {
      label: "Filtros",
      bot: "Bot",
      appearance: "Apariencia",
      from: "Desde",
      to: "Hasta",
      apply: "Aplicar",
      status: "Estado de las conversaciones",
    },
    list: listTextsEs,
    empty: "No hay conversaciones con estos filtros. Las nuevas aparecen aquí en cuanto alguien escribe en el chat.",
    error: "No se pudieron cargar las conversaciones a las 10:44. Último dato bueno: 10:30.",
    retry: "Reintentar",
  } satisfies ConversationsListTexts,
  listMeta: { admin: "7 de 83", client: "5 de 53" },
  status: { all: "Todas", unresolved: "Sin resolver", resolved: "Resueltas" },
  allBots: "Todos los bots",
  allAppearances: "Todas las apariencias",
  pages: "Páginas de conversaciones",
  page: "Página 1 de 12",
  previous: "Anterior",
  next: "Siguiente",
  clearFilters: "Quitar los filtros",
};

const en: typeof es = {
  states: {
    label: "Template states",
    admin: "Admin",
    client: "Client",
    empty: "Empty",
    loading: "Loading",
    error: "Error",
  },
  texts: {
    title: "Conversations",
    subtitle: "Last 30 days",
    listTitle: "Conversations",
    filters: {
      label: "Filters",
      bot: "Bot",
      appearance: "Appearance",
      from: "From",
      to: "To",
      apply: "Apply",
      status: "Conversation status",
    },
    list: listTextsEn,
    empty: "No conversations match these filters. New ones show up here as soon as someone writes in the chat.",
    error: "Conversations could not be loaded at 10:44. Last good data: 10:30.",
    retry: "Retry",
  },
  listMeta: { admin: "7 of 83", client: "5 of 53" },
  status: { all: "All", unresolved: "Unresolved", resolved: "Resolved" },
  allBots: "All bots",
  allAppearances: "All appearances",
  pages: "Conversation pages",
  page: "Page 1 of 12",
  previous: "Previous",
  next: "Next",
  clearFilters: "Clear the filters",
};

export const copy: Record<Lang, typeof es> = { es, en };
