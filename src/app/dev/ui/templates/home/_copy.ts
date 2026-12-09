// Texts of the client home template page (es/en). Gallery only.
import type { ClientHomeTexts } from "@/ui/templates/home/ClientHomeTemplate";
import type { MonthUsageTexts } from "@/ui/templates/home/MonthUsageCard";

import type { Lang } from "../../_copy";

export type HomeState = "default" | "no-finding" | "loading" | "empty" | "error" | "no-rate" | "provisional";

type HomeCopy = {
  states: { label: string } & Record<HomeState, string>;
  texts: ClientHomeTexts;
  usage: MonthUsageTexts;
  /** "{n} bots" and the day of the month, as the platform i18n would deliver it. */
  subtitle: string;
  emptySubtitle: string;
  kpis: { title: string; meta: string; retry: string; error: string; labels: [string, string, string, string]; deltas: [string, string, string, string]; emptyResolved: string };
  usageText: {
    day: string;
    closes: string;
    /** First month without activity. */
    empty: string;
    error: string;
    months: [string, string, string];
    /** Name of the month the card is about, lowercase. */
    title: (month: string) => string;
  };
  botsError: string;
};

const es: HomeCopy = {
  states: {
    label: "Estados de la plantilla",
    default: "Con hallazgo",
    "no-finding": "Sin hallazgo",
    loading: "Cargando",
    empty: "Primer mes, sin actividad",
    error: "Error en los bloques",
    "no-rate": "Sin tipo de cambio",
    provisional: "Mes anterior provisional",
  },
  texts: {
    bots: {
      title: "Tus bots",
      meta: "Conversaciones de diciembre",
      columns: { bot: "Bot", appearances: "Apariencias", conversations: "Conversaciones" },
      empty: "Todavía no tienes ningún bot. Cuando tu administrador cree el primero aparecerá aquí, con las conversaciones del mes.",
      missing: "Sin dato",
      retry: "Reintentar",
    },
  },
  usage: {
    title: "Consumo de diciembre",
    estimate: "Estimación",
    total: "Total hasta hoy",
    forecast: "Previsión a fin de mes",
    previous: "Meses anteriores",
    provisional: "Provisional",
    note: "Estimación de consumo, no es una factura. Impuestos no incluidos.",
    noRate: "Sin tipo de cambio: el total aparecerá en cuanto haya uno. Los meses cerrados no cambian.",
    missing: "Sin dato",
    retry: "Reintentar",
  },
  subtitle: "1 bot · diciembre de 2026, día 8 de 31",
  emptySubtitle: "Sin bots todavía · diciembre de 2026, día 8 de 31",
  kpis: {
    title: "Diciembre hasta hoy",
    meta: "del 1 al 8 de diciembre",
    retry: "Reintentar",
    error: "No se han podido leer las cifras del mes. Último dato bueno: hoy, 09:40.",
    labels: ["Conversaciones", "Contactos recibidos", "Resueltas por Faro", "Preguntas sin respuesta"],
    deltas: ["En 1 bot", "El último, hoy 09:20", "De las 16 conversaciones", "Esperan una respuesta tuya"],
    emptyResolved: "Aún no hay conversaciones",
  },
  usageText: {
    day: "Día 8 de 31",
    closes: "Fin de mes: 31 de diciembre",
    empty: "Todavía no hay consumo este mes. El total aparecerá con la primera conversación de tu bot.",
    error: "No se ha podido actualizar el consumo. Último dato bueno: hoy, 09:40.",
    months: ["noviembre de 2026", "octubre de 2026", "septiembre de 2026"],
    title: (month) => `Consumo de ${month}`,
  },
  botsError: "No se ha podido leer la lista de bots. Último dato bueno: hoy, 09:40.",
};

const en: HomeCopy = {
  states: {
    label: "Template states",
    default: "With a finding",
    "no-finding": "No finding",
    loading: "Loading",
    empty: "First month, no activity",
    error: "Errors in the blocks",
    "no-rate": "No exchange rate",
    provisional: "Previous month provisional",
  },
  texts: {
    bots: {
      title: "Your bots",
      meta: "December conversations",
      columns: { bot: "Bot", appearances: "Appearances", conversations: "Conversations" },
      empty: "You have no bot yet. When your administrator creates the first one it will show up here, with the month's conversations.",
      missing: "No data",
      retry: "Retry",
    },
  },
  usage: {
    title: "December usage",
    estimate: "Estimate",
    total: "Total so far",
    forecast: "End-of-month forecast",
    previous: "Previous months",
    provisional: "Provisional",
    note: "Usage estimate, not an invoice. Taxes not included.",
    noRate: "No exchange rate: the total will appear as soon as there is one. Closed months do not change.",
    missing: "No data",
    retry: "Retry",
  },
  subtitle: "1 bot · December 2026, day 8 of 31",
  emptySubtitle: "No bots yet · December 2026, day 8 of 31",
  kpis: {
    title: "December so far",
    meta: "1 to 8 December",
    retry: "Retry",
    error: "The month's figures could not be read. Last good data: today, 09:40.",
    labels: ["Conversations", "Contacts received", "Resolved by Faro", "Unanswered questions"],
    deltas: ["In 1 bot", "The latest, today 09:20", "Of the 16 conversations", "Waiting for your answer"],
    emptyResolved: "No conversations yet",
  },
  usageText: {
    day: "Day 8 of 31",
    closes: "Month end: 31 December",
    empty: "There is no usage yet this month. The total will appear with your bot's first conversation.",
    error: "Usage could not be refreshed. Last good data: today, 09:40.",
    months: ["November 2026", "October 2026", "September 2026"],
    title: (month) => `${month} usage`,
  },
  botsError: "The list of bots could not be read. Last good data: today, 09:40.",
};

export const copy: Record<Lang, HomeCopy> = { es, en };
