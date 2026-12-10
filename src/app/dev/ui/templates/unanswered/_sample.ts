// Faro's unanswered questions of December 2026, as `analytics` stores them: plain text from the model, in the
// visitors' language (content, so Spanish in both panel languages). Counts match the Resumen sample: 5 distinct questions.
import type { UnansweredRow } from "@/ui/templates/unanswered/UnansweredTemplate";

import type { Lang } from "../../_copy";
import { count } from "../../_sample";

type Question = { id: string; question: string; conversations: number; lastAsked: Record<Lang, string>; dateTime: string };

export const questions: Question[] = [
  {
    id: "q-canarias",
    question: "¿Hacéis envíos a Canarias?",
    conversations: 3,
    lastAsked: { es: "hoy 10:58", en: "today 10:58" },
    dateTime: "2026-12-08T10:58",
  },
  {
    id: "q-rueda",
    question: "¿Tenéis portabultos para una rueda de 16 pulgadas?",
    conversations: 2,
    lastAsked: { es: "hoy 09:15", en: "today 09:15" },
    dateTime: "2026-12-08T09:15",
  },
  {
    id: "q-cargador",
    question: "¿Qué cargador necesito para una batería de 36 V?",
    conversations: 2,
    lastAsked: { es: "5 dic", en: "5 Dec" },
    dateTime: "2026-12-05T07:20",
  },
  {
    id: "q-transferencia",
    question: "¿Puedo pagar con transferencia a 30 días?",
    conversations: 1,
    lastAsked: { es: "3 dic", en: "3 Dec" },
    dateTime: "2026-12-03T16:12",
  },
  {
    id: "q-taller",
    question: "¿Hacéis el montaje en taller o solo vendéis el material?",
    conversations: 1,
    lastAsked: { es: "1 dic", en: "1 Dec" },
    dateTime: "2026-12-01T12:40",
  },
];

/** The rows with their links: one conversation that asked it, and the knowledge form with the question written. */
export function rows(lang: Lang, hrefs: { conversation: string; add: string }): UnansweredRow[] {
  return questions.map((q) => ({
    id: q.id,
    question: q.question,
    conversations: count(lang, q.conversations),
    lastAsked: q.lastAsked[lang],
    dateTime: q.dateTime,
    conversationHref: hrefs.conversation,
    addHref: hrefs.add,
  }));
}

export const months = [
  { value: "2026-12", label: { es: "Diciembre de 2026", en: "December 2026" } },
  { value: "2026-11", label: { es: "Noviembre de 2026", en: "November 2026" } },
  { value: "2026-10", label: { es: "Octubre de 2026", en: "October 2026" } },
];
