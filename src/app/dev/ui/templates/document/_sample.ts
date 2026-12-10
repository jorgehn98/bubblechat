// One of Faro's documents. Its name and text are content, so they stay in
// Spanish in both languages; figures and dates arrive preformatted.
import type { Lang } from "../../_copy";
import { count, sample } from "../../_sample";

export const doc = {
  name: "Manual de montaje EBIKE-KIT-250.pdf",
  size: { es: "2,3 MB · 36 páginas", en: "2.3 MB · 36 pages" },
  characters: 61204,
  chunks: 48,
  uploadedBy: sample.viewer,
  uploaded: { es: "hoy a las 10:42", en: "today at 10:42" },
  embedding: "qwen/qwen3-embedding-8b · 1536",
};

export const characters = (lang: Lang, n: number) => `${count(lang, n)} ${lang === "es" ? "caracteres" : "characters"}`;
export const chunks = (lang: Lang, n: number) => `${count(lang, n)} ${lang === "es" ? "trozos" : "chunks"}`;

export const previewText = `# Manual de montaje · EBIKE-KIT-250

## 1. Antes de empezar

El EBIKE-KIT-250 funciona a 36 V en corriente continua. Nunca conectes el motor directamente a la red de 230 V: necesita una batería de 36 V con una capacidad de al menos 8 Ah.

Ejemplo: una batería de 36 V y 10 Ah almacena 360 Wh, que dan para unos 50 km con asistencia media.

## 2. Montaje de la rueda

El motor va en la rueda trasera. Afloja las tuercas del eje, retira la rueda original y monta la del kit con las arandelas antigiro incluidas. Aprieta las tuercas a 40 N·m.

Para unir el cable del motor usa el conector estanco de 3 pines. Respeta la marca de cada pin: no fuerces el conector.

## 3. Uso con lluvia

La protección IPX5 aguanta salpicaduras y lluvia, pero no la inmersión. Tras una ruta mojada, seca los conectores y guarda la batería en un lugar seco.

## 4. Rutas largas

A partir de 60 km la asistencia se reduce al final de la batería. Lleva una segunda batería o planifica una recarga. No cargues la batería por encima de 45 °C ni con el cargador de otra tensión.

## 5. Garantía

La garantía es de 3 años si el montaje sigue este manual. No cubre golpes en el eje ni cargadores de otra tensión.`;
