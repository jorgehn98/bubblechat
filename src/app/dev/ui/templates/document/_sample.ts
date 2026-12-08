// One of Faro's documents. Its name and text are content, so they stay in
// Spanish in both languages; figures and dates arrive preformatted.
import type { Lang } from "../../_copy";
import { count, sample } from "../../_sample";

export const doc = {
  name: "Manual de instalación TIRA-24V-IP65.pdf",
  size: { es: "2,3 MB · 36 páginas", en: "2.3 MB · 36 pages" },
  characters: 61204,
  chunks: 48,
  uploadedBy: sample.viewer,
  uploaded: { es: "hoy a las 10:42", en: "today at 10:42" },
  embedding: "qwen/qwen3-embedding-8b · 1536",
};

export const characters = (lang: Lang, n: number) => `${count(lang, n)} ${lang === "es" ? "caracteres" : "characters"}`;
export const chunks = (lang: Lang, n: number) => `${count(lang, n)} ${lang === "es" ? "trozos" : "chunks"}`;

export const previewText = `# Manual de instalación · TIRA-24V-IP65

## 1. Antes de empezar

La TIRA-24V-IP65 funciona a 24 V en corriente continua. Nunca la conectes directamente a la red de 230 V: necesita una fuente de alimentación de 24 V con al menos un 20 % más de potencia que el total de la tira.

Ejemplo: 5 metros a 14,4 W/m suman 72 W, así que la fuente debe ser de 90 W o más.

## 2. Corte y empalme

La tira se puede cortar cada 10 cm, siempre por las marcas con el símbolo de las tijeras. Cortar fuera de las marcas deja sin luz el tramo afectado.

Para empalmar dos tramos usa el conector rápido de 10 mm o suelda los cuatro contactos. Respeta la polaridad: el positivo (+) con el positivo.

## 3. Montaje en exterior

La protección IP65 aguanta salpicaduras y lluvia, pero no la inmersión. En exterior, monta la tira dentro de un perfil de aluminio con difusor y sella los extremos con los tapones de silicona incluidos.

## 4. Tiradas largas

A partir de 5 metros la luz cae al final de la tira. Alimenta los dos extremos o pon una segunda fuente cada 5 metros. No encadenes más de 10 metros desde un mismo punto.

## 5. Garantía

La garantía es de 3 años si la instalación sigue este manual. No cubre cortes fuera de las marcas ni fuentes de alimentación de otra tensión.`;