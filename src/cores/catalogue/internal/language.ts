/** The languages of the product; a catalogue has no language of its own, so it is guessed from what it says. */
export type CatalogueLanguage = "es" | "en";

// A heuristic, not a language detector. Words that mean the same in Spanish and English ("a", "on", "en", "color", "model",
// "material") are in no list. The Spanish ones come in two kinds: those no other Romance language of a catalogue writes
// the same way (SPANISH_ONLY), and those Portuguese, Catalan, French or Italian share ("de", "la", "el", "un", "una",
// "para", "por"...: SPANISH_SHARED). A text is Spanish only if it has at least one of the first kind, an ñ, ¿ or ¡: the shared
// words and the accented vowels (all of those languages have them) only add weight once that is met. "y" is not listed: it
// is a letter name in English product codes ("Y-piece"). An unclear text gets null and the generic instruction.
const SPANISH_ONLY = new Set(
  (
    "los las unos unas con sin sus " +
    "negro blanco rojo amarillo naranja plateado dorado acero " +
    "nombre precio descripcion cantidad tamano ancho"
  ).split(" "),
);
const SPANISH_SHARED = new Set(
  (
    "de del la el un una para por al que su se " +
    "azul verde gris marca talla categoria medidas peso largo alto"
  ).split(" "),
);
const ENGLISH = new Set(
  (
    "the and with for of to is are an from by or your this that it " +
    "black white red blue green yellow gray grey orange silver gold steel wood " +
    "name price description brand quantity size weight width length height category"
  ).split(" "),
);
const ENYE = /ñ/u;
const ACCENTED_VOWEL = /[áéíóú]/u;
const SPANISH_PUNCTUATION = /[¿¡]/gu;

/** Fewest words of the winning language, and how many times it must outnumber the other, to call a language. */
const MIN_WORDS = 2;
const LEAD = 2;

/** `es` or `en` when the texts (column labels and cell values) clearly lean to one, null when unclear: few words or both. */
export function guessLanguage(texts: Iterable<string>): CatalogueLanguage | null {
  let only = 0;
  let weight = 0;
  let en = 0;
  for (const text of texts) {
    const normalized = text.normalize("NFC").toLowerCase();
    only += normalized.match(SPANISH_PUNCTUATION)?.length ?? 0;
    for (const word of normalized.split(/[^\p{L}]+/u)) {
      if (SPANISH_ONLY.has(word) || ENYE.test(word)) only++;
      else if (SPANISH_SHARED.has(word) || ACCENTED_VOWEL.test(word)) weight++;
      else if (ENGLISH.has(word)) en++;
    }
  }
  const es = only > 0 ? only + weight : 0;
  if (es >= MIN_WORDS && es >= LEAD * en) return "es";
  if (en >= MIN_WORDS && en >= LEAD * es) return "en";
  return null;
}
