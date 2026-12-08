// Sample data shared by the writer-B template pages. Fictional names only.
// Visitor and bot messages are content, so they stay in Spanish in both
// languages; times, topics and amounts arrive preformatted per language, as
// the platform i18n will deliver them.
import type { ConversationRow } from "@/ui/templates/conversations/ConversationList";

import type { Lang } from "../_copy";
import { count, sample } from "../_sample";

type ByLang = Record<Lang, string>;

export const T = "/dev/ui/templates";

export const appearances = [
  { id: "lumbre", name: "Lumbre Norte", domain: "lumbrenorte.example", coat: "#002d44", conversations30d: 41 },
  { id: "claraluz", name: "Claraluz", domain: "claraluz.example", coat: "#FFCB00", conversations30d: 9 },
  { id: "contrata", name: "Contrata Luz", domain: "contrataluz.example", coat: "#3a3c44", conversations30d: 3 },
] as const;

export const otherClients = {
  ribera: { name: "Panadería Ribera (muestra)", coat: "#b45309" },
  sol: { name: "Clínica Dental Sol (muestra)", coat: "#0f766e" },
  orbe: { name: "Talleres Orbe (muestra)", coat: "#4338ca" },
} as const;

export const models = [
  { id: "anthropic/claude-haiku-5-5", label: "anthropic/claude-haiku-5-5" },
  { id: "openai/gpt-5.5-mini", label: "openai/gpt-5.5-mini" },
  { id: "google/gemini-3-flash", label: "google/gemini-3-flash" },
  { id: "mistralai/mistral-medium-4", label: "mistralai/mistral-medium-4" },
];

type Conv = {
  id: string;
  time: ByLang;
  dateTime: string;
  appearance: { name: string; coat: string };
  bot: string;
  question: string;
  answer: string;
  status: ConversationRow["status"];
  topic: ByLang;
  messages: number;
  cost: ByLang;
};

const ap = (i: 0 | 1 | 2) => ({ name: appearances[i].name, coat: appearances[i].coat });

const faro: Conv[] = [
  {
    id: "c-1042",
    time: { es: "hoy 10:42", en: "today 10:42" },
    dateTime: "2026-12-08T10:42",
    appearance: ap(0),
    bot: sample.bot,
    question: "¿Tenéis stock de la BOMB-E27-RGB-9W?",
    answer: "Sí, hay stock de BOMB-E27-RGB-9W. ¿Quieres la ficha técnica?",
    status: "resolved",
    topic: { es: "Stock", en: "Stock" },
    messages: 6,
    cost: { es: "0,021 €", en: "€0.021" },
  },
  {
    id: "c-0915",
    time: { es: "hoy 09:15", en: "today 09:15" },
    dateTime: "2026-12-08T09:15",
    appearance: ap(0),
    bot: sample.bot,
    question: "Necesito un panel para un hueco rectangular de 620 x 300",
    answer: "No encuentro referencias para 620 x 300. Te paso con el equipo.",
    status: "unresolved",
    topic: { es: "Guía de cortes", en: "Cutting guide" },
    messages: 8,
    cost: { es: "0,034 €", en: "€0.034" },
  },
  {
    id: "c-1803",
    time: { es: "ayer 18:03", en: "yesterday 18:03" },
    dateTime: "2026-12-07T18:03",
    appearance: ap(1),
    bot: sample.bot,
    question: "¿Me mandáis el manual de sincronización del mando?",
    answer: "Te lo he enviado a tu email.",
    status: "resolved",
    topic: { es: "Manuales", en: "Manuals" },
    messages: 5,
    cost: { es: "0,012 €", en: "€0.012" },
  },
  {
    id: "c-1230",
    time: { es: "ayer 12:30", en: "yesterday 12:30" },
    dateTime: "2026-12-07T12:30",
    appearance: ap(0),
    bot: sample.bot,
    question: "Precio de la tira LED 24V por metro",
    answer: "La TIRA-24V-IP65 está a 8,90 €/m (sin IVA).",
    status: "resolved",
    topic: { es: "Precios", en: "Prices" },
    messages: 4,
    cost: { es: "0,009 €", en: "€0.009" },
  },
  {
    id: "c-0612",
    time: { es: "6 dic", en: "6 Dec" },
    dateTime: "2026-12-06",
    appearance: ap(2),
    bot: sample.bot,
    question: "Quiero que me llame un comercial",
    answer: "Hecho, te llamarán en horario de oficina.",
    status: "resolved",
    topic: { es: "Contacto", en: "Contact" },
    messages: 7,
    cost: { es: "0,015 €", en: "€0.015" },
  },
];

const others: Conv[] = [
  {
    id: "c-0950",
    time: { es: "hoy 09:50", en: "today 09:50" },
    dateTime: "2026-12-08T09:50",
    appearance: otherClients.ribera,
    bot: "Encargos",
    question: "¿Hacéis tartas sin gluten por encargo para el sábado?",
    answer: "No he podido consultar los pedidos ahora mismo. ¿Te llamamos?",
    status: "unresolved",
    topic: { es: "Pedidos", en: "Orders" },
    messages: 3,
    cost: { es: "0,006 €", en: "€0.006" },
  },
  {
    id: "c-0830",
    time: { es: "hoy 08:30", en: "today 08:30" },
    dateTime: "2026-12-08T08:30",
    appearance: otherClients.sol,
    bot: "Recepción",
    question: "¿Tenéis cita para una limpieza esta semana?",
    answer: "Hay hueco el jueves a las 17:00. ¿Te la reservo?",
    status: "resolved",
    topic: { es: "Citas", en: "Appointments" },
    messages: 6,
    cost: { es: "0,011 €", en: "€0.011" },
  },
];

/** The message count with its unit, as the platform i18n will deliver it. */
const messagesLabel = (lang: Lang, n: number) =>
  lang === "es" ? (n === 1 ? "1 mensaje" : `${count(lang, n)} mensajes`) : n === 1 ? "1 message" : `${count(lang, n)} messages`;

const toRow = (lang: Lang) => (c: Conv): ConversationRow => ({
  id: c.id,
  href: `${T}/transcript`,
  time: c.time[lang],
  dateTime: c.dateTime,
  appearance: c.appearance,
  bot: c.bot,
  question: c.question,
  answer: c.answer,
  status: c.status,
  topic: c.topic[lang],
  messages: messagesLabel(lang, c.messages),
  cost: c.cost[lang],
});

/** Faro's conversations (what a Lumbre Norte user sees). */
export function faroConversations(lang: Lang): ConversationRow[] {
  return faro.map(toRow(lang));
}

/** Every client's, newest first (what the admin sees). */
export function allConversations(lang: Lang): ConversationRow[] {
  return [faro[0]!, others[0]!, faro[1]!, others[1]!, ...faro.slice(2)].map(toRow(lang));
}
