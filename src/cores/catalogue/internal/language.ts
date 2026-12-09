/** The languages of the product; a catalogue has no language of its own, so it is guessed from what it says. */
export type CatalogueLanguage = "es" | "en";

// Function words and the most common words of a catalogue that mean the same in no other language of the two. Words that are
// both ("a", "on", "en", "color", "model", "material") are left out. Accents are not listed: an accented token counts as Spanish.
const SPANISH = new Set(
  (
    "de del la las el los un una unos unas con sin para por al que su sus se " +
    "negro blanco rojo azul verde amarillo gris naranja plateado dorado acero " +
    "nombre precio descripcion marca cantidad talla tamano categoria medidas peso ancho largo alto"
  ).split(" "),
);
const ENGLISH = new Set(
  (
    "the and with for of to is are an from by or your this that it " +
    "black white red blue green yellow gray grey orange silver gold steel wood " +
    "name price description brand quantity size weight width length height category"
  ).split(" "),
);
const SPANISH_LETTER = /[ñáéíóú]/u;

/** Fewest words of the winning language, and how many times it must outnumber the other, to call a language. */
const MIN_WORDS = 2;
const LEAD = 2;

/** `es` or `en` when the texts (column labels and cell values) clearly lean to one, null when unclear: few words or both. */
export function guessLanguage(texts: Iterable<string>): CatalogueLanguage | null {
  let es = 0;
  let en = 0;
  for (const text of texts) {
    for (const word of text.normalize("NFC").toLowerCase().split(/[^\p{L}]+/u)) {
      if (SPANISH.has(word) || SPANISH_LETTER.test(word)) es++;
      else if (ENGLISH.has(word)) en++;
    }
  }
  if (es >= MIN_WORDS && es >= LEAD * en) return "es";
  if (en >= MIN_WORDS && en >= LEAD * es) return "en";
  return null;
}
