import type { ConversationResolution, ConversationRow } from "@/ui/templates/conversations/ConversationList";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";
import { allConversations, appearances, faroConversations } from "../_sample-b";
import { analysisWords } from "./_copy";
import type { FlagKey, IntentKey } from "./_copy";

export { allConversations, faroConversations } from "../_sample-b";

export const botOptions = ["Faro", "Mostrador", "Encargos", "Recepción", "Citas", "Recambios", "Flotas"].map((name) => ({
  value: name.toLowerCase(),
  label: name,
}));

export const appearanceOptions = appearances.map((a) => ({ value: a.id, label: a.name }));

export const range = { from: "2026-11-09", to: "2026-12-08" };

export const clientName = sample.client.name;

/** What the analysis concluded about a conversation; one without an entry has not been analysed yet. */
type Analysis = { status: ConversationResolution; intent: IntentKey; flag?: FlagKey };

export const analyses: Record<string, Analysis> = {
  "c-1042": { status: "resolved", intent: "availability" },
  "c-0915": { status: "unresolved", intent: "product_info", flag: "bot_error" },
  "c-1803": { status: "resolved", intent: "technical" },
  "c-1230": { status: "resolved", intent: "price" },
  "c-0612": { status: "unclear", intent: "contact_request", flag: "human_requested" },
  "c-0950": { status: "unresolved", intent: "order_status" },
  "c-0830": { status: "resolved", intent: "availability" },
  "c-1130": { status: "unresolved", intent: "other" },
  "c-0720": { status: "unresolved", intent: "technical", flag: "complaint" },
};

const ap = (i: 0 | 1 | 2) => ({ name: appearances[i].name, coat: appearances[i].coat });

/** Faro's conversations that the shared sample does not have: one still being analysed and two more unresolved. */
function extraFaro(lang: Lang): Record<"c-1058" | "c-1130" | "c-0720", ConversationRow> {
  const t = (es: string, en: string) => (lang === "es" ? es : en);
  const base = { href: "", bot: sample.bot };
  return {
    "c-1058": {
      ...base,
      id: "c-1058",
      time: t("hoy 10:58", "today 10:58"),
      dateTime: "2026-12-08T10:58",
      appearance: ap(0),
      question: "¿Cuánto tarda el envío a Canarias?",
      answer: "Un momento, lo consulto.",
      messages: t("2 mensajes", "2 messages"),
      cost: t("0,004 €", "€0.004"),
    },
    "c-1130": {
      ...base,
      id: "c-1130",
      time: t("ayer 11:30", "yesterday 11:30"),
      dateTime: "2026-12-07T11:30",
      appearance: ap(1),
      question: "¿Hacéis envíos a Canarias?",
      answer: "No tengo información de envíos fuera de la península. Te paso con el equipo.",
      messages: t("4 mensajes", "4 messages"),
      cost: t("0,008 €", "€0.008"),
    },
    "c-0720": {
      ...base,
      id: "c-0720",
      time: t("5 dic", "5 Dec"),
      dateTime: "2026-12-05T07:20",
      appearance: ap(0),
      question: "¿Qué cargador necesito para una batería de 36 V?",
      answer: "No encuentro ese dato en la ficha. ¿Quieres que lo consulte el equipo?",
      messages: t("9 mensajes", "9 messages"),
      cost: t("0,027 €", "€0.027"),
    },
  };
}

/** The same rows with the analysis the list shows: the pill, the intent and, when flagged, why. */
function analysed(lang: Lang, rows: ConversationRow[]): ConversationRow[] {
  const words = analysisWords[lang];
  return rows.map((row) => {
    const a = analyses[row.id];
    // The topic stands for the analysis until there is one; with it the intent says more.
    if (a === undefined) return { ...row, status: undefined, topic: undefined };
    return { ...row, status: a.status, topic: undefined, intent: words.intents[a.intent], flag: a.flag === undefined ? undefined : words.flags[a.flag] };
  });
}

/** Faro's conversations with their analysis (what a Ciclos Alameda user sees), newest first. */
export function analysedFaro(lang: Lang): ConversationRow[] {
  const x = extraFaro(lang);
  const [c1042, c0915, c1803, c1230, c0612] = faroConversations(lang) as [ConversationRow, ConversationRow, ConversationRow, ConversationRow, ConversationRow];
  return analysed(lang, [x["c-1058"], c1042, c0915, c1803, c1230, x["c-1130"], c0612, x["c-0720"]]);
}

/** Every client's, newest first, with their analysis (what the admin sees). */
export function analysedAll(lang: Lang): ConversationRow[] {
  const x = extraFaro(lang);
  const [c1042, c0950, c0915, c0830, c1803, c1230, c0612] = allConversations(lang) as [ConversationRow, ConversationRow, ConversationRow, ConversationRow, ConversationRow, ConversationRow, ConversationRow];
  return analysed(lang, [x["c-1058"], c1042, c0950, c0915, c0830, c1803, c1230, x["c-1130"], c0612, x["c-0720"]]);
}

export const unresolvedOnly = (rows: ConversationRow[]) => rows.filter((r) => r.status === "unresolved");
export const flaggedOnly = (rows: ConversationRow[]) => rows.filter((r) => r.flag !== undefined);
