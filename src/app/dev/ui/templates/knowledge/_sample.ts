// Faro's documents. Names are content, so they stay in Spanish in both
// languages; sizes, counts and dates arrive preformatted per language, as
// the platform i18n will deliver them.
import type { DocumentStatus, DocumentType } from "@/ui/templates/knowledge/DocumentStatus";

import type { Lang } from "../../_copy";
import { count } from "../../_sample";

type ByLang = Record<Lang, string>;

export type SampleDocument = {
  id: string;
  name: string;
  type: DocumentType;
  size: ByLang;
  chunks: number;
  updated: ByLang;
};

const pages = (n: number): ByLang => ({ es: `${count("es", n)} páginas`, en: `${count("en", n)} pages` });

export const documents: SampleDocument[] = [
  {
    id: "d-manual",
    name: "Manual de montaje EBIKE-KIT-250.pdf",
    type: "pdf",
    size: pages(36),
    chunks: 48,
    updated: { es: "hoy 10:42", en: "today 10:42" },
  },
  {
    id: "d-compat",
    name: "Guía de compatibilidad BAT-36V-10AH.docx",
    type: "docx",
    size: { es: "1,8 MB", en: "1.8 MB" },
    chunks: 21,
    updated: { es: "ayer 18:03", en: "yesterday 18:03" },
  },
  {
    id: "d-envios",
    name: "Envíos y devoluciones",
    type: "text",
    size: { es: "14 KB", en: "14 KB" },
    chunks: 9,
    updated: { es: "3 dic", en: "3 Dec" },
  },
  {
    id: "d-faq",
    name: "Preguntas frecuentes.md",
    type: "md",
    size: { es: "22 KB", en: "22 KB" },
    chunks: 14,
    updated: { es: "28 nov", en: "28 Nov" },
  },
  {
    id: "d-ficha",
    name: "Ficha CASC-URB-M.pdf",
    type: "pdf",
    size: pages(4),
    chunks: 6,
    updated: { es: "hace 1 min", en: "1 min ago" },
  },
];

/** Which sample document is in which status, per gallery state. */
export function statusOf(state: string, id: string): DocumentStatus {
  if (id === "d-ficha" && (state === "queued" || state === "processing" || state === "failed")) return state;
  if (id === "d-ficha" && state === "stuck") return "processing";
  if (id === "d-manual" && state === "replacing") return "replacing";
  return "ready";
}

export const botOptions = [
  { value: "faro", label: "Faro" },
  { value: "chispa", label: "Chispa (muestra)" },
];