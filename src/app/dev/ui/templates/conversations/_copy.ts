import type { ConversationListTexts } from "@/ui/templates/conversations/ConversationList";
import type { ConversationsListTexts } from "@/ui/templates/conversations/ConversationsListTemplate";

import type { Lang } from "../../_copy";

export const listTextsEs: ConversationListTexts = {
  status: { resolved: "Resuelta", unresolved: "Sin resolver" },
  unclear: "No está claro",
  flagged: "Marcada",
  costLabel: "Estimación",
  missing: "Sin dato",
};

export const listTextsEn: ConversationListTexts = {
  status: { resolved: "Resolved", unresolved: "Unresolved" },
  unclear: "Unclear",
  flagged: "Flagged",
  costLabel: "Estimate",
  missing: "No data",
};

/** The analysis's closed lists in words, for every page that shows an analysis. */
export type IntentKey = "product_info" | "price" | "availability" | "order_status" | "technical" | "contact_request" | "complaint" | "other";
export type FlagKey = "human_requested" | "complaint" | "abuse" | "bot_error" | "other";

export const analysisWords = {
  es: {
    intents: {
      product_info: "Información de producto",
      price: "Precio",
      availability: "Disponibilidad",
      order_status: "Estado de un pedido",
      technical: "Consulta técnica",
      contact_request: "Petición de contacto",
      complaint: "Queja",
      other: "Otra",
    } satisfies Record<IntentKey, string>,
    flags: {
      human_requested: "Pidió hablar con una persona",
      complaint: "Se quejó",
      abuse: "Usó lenguaje ofensivo",
      bot_error: "El bot falló",
      other: "Otro motivo",
    } satisfies Record<FlagKey, string>,
    resolutions: { resolved: "Resuelta", unresolved: "Sin resolver", unclear: "No está claro" },
    sentiments: { negative: "Negativo", neutral: "Neutro", positive: "Positivo" },
  },
  en: {
    intents: {
      product_info: "Product information",
      price: "Price",
      availability: "Availability",
      order_status: "Order status",
      technical: "Technical question",
      contact_request: "Contact request",
      complaint: "Complaint",
      other: "Other",
    } satisfies Record<IntentKey, string>,
    flags: {
      human_requested: "Asked for a person",
      complaint: "Complained",
      abuse: "Used abusive language",
      bot_error: "The bot failed",
      other: "Other reason",
    } satisfies Record<FlagKey, string>,
    resolutions: { resolved: "Resolved", unresolved: "Unresolved", unclear: "Unclear" },
    sentiments: { negative: "Negative", neutral: "Neutral", positive: "Positive" },
  },
} as const;

const es = {
  states: {
    label: "Estados de la plantilla",
    admin: "Admin",
    client: "Cliente",
    unresolved: "Admin · Sin resolver",
    flagged: "Admin · Marcadas",
    "client-unresolved": "Cliente · Sin resolver",
    "client-flagged": "Cliente · Marcadas",
    "unresolved-empty": "Sin resolver · vacía",
    "flagged-empty": "Marcadas · vacía",
    "analytics-off": "Analítica apagada",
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
  status: { all: "Todas", unresolved: "Sin resolver", flagged: "Marcadas" },
  /** The empty list of each analysis tab: when it will fill up. */
  emptyTab: {
    unresolved: "No hay conversaciones sin resolver. Aquí aparecen las que el análisis da por no resueltas cuando llevan un rato sin mensajes.",
    flagged: "No hay conversaciones marcadas. Aquí aparecen las que piden hablar con una persona, las quejas y los fallos del bot.",
  },
  tabMeta: (n: string) => `${n} conversaciones`,
  allBots: "Todos los bots",
  allAppearances: "Todas las apariencias",
  pages: "Páginas de conversaciones",
  page: "Página 1 de 12",
  previous: "Anterior",
  next: "Siguiente",
  daysHelp: "Los días cuentan en UTC.",
  clearFilters: "Quitar los filtros",
  allTab: "Ver todas las conversaciones",
};

const en: typeof es = {
  states: {
    label: "Template states",
    admin: "Admin",
    client: "Client",
    unresolved: "Admin · Unresolved",
    flagged: "Admin · Flagged",
    "client-unresolved": "Client · Unresolved",
    "client-flagged": "Client · Flagged",
    "unresolved-empty": "Unresolved · empty",
    "flagged-empty": "Flagged · empty",
    "analytics-off": "Analytics off",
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
  status: { all: "All", unresolved: "Unresolved", flagged: "Flagged" },
  emptyTab: {
    unresolved: "No unresolved conversations. The ones the analysis finds unresolved show up here once they have had no messages for a while.",
    flagged: "No flagged conversations. The ones that ask for a person, complaints and bot failures show up here.",
  },
  tabMeta: (n: string) => `${n} conversations`,
  allBots: "All bots",
  allAppearances: "All appearances",
  pages: "Conversation pages",
  page: "Page 1 of 12",
  previous: "Previous",
  next: "Next",
  daysHelp: "Days count in UTC.",
  clearFilters: "Clear the filters",
  allTab: "See all conversations",
};

export const copy: Record<Lang, typeof es> = { es, en };
