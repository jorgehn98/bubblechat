import { createHash } from "node:crypto";

import { STOP_WORDS } from "@/platform/text";

// The one place that decides how references and searchable text are normalised. Writing a row
// and querying use these same functions, so a query always normalises the way the data did.

/** NFKD without the combining marks, lowercase, spaces collapsed: "Camión  Rojo" → "camion rojo". */
export function foldText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The reference as compared exactly: NFKC, lowercase, spaces collapsed and trimmed. Accents stay. */
export function normalizeRef(ref: string): string {
  return ref.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The reference with only letters and digits, accents removed: "AB-12 / é" → "ab12e". */
export function compactRef(ref: string): string {
  return foldText(ref).replace(/[^\p{L}\p{N}]/gu, "");
}

/** A query word with its two spellings: a quantity may be stored as "15w" or as "15 w", and a plain word has just one. */
export interface QueryTerm {
  joined: string;
  split: string;
}

const NUMBER = /^\d+(?:[.,]\d+)?$/u;
/** The units a catalogue measures or counts in, folded, that may be written apart from their number. */
const UNITS = new Set(
  (
    "w kw wh kwh v kv vac vdc va kva ma ah mah ohm hz khz mhz ghz k lm lux cd db nm um mm cm dm m mts km pulg ft yd mg g gr kg t oz lb lbs " +
    "ml cl dl l lt cc gal kb mb gb tb mbps gbps px mp fps dpi rpm ms min h bar psi pa kpa mpa n hp cv btu ud uds und pz pza pzas pcs pc"
  ).split(" "),
);
const GLUED_QUANTITY = /^(\d+(?:[.,]\d+)?)(\p{L}{1,4})$/u;

/**
 * The words of a folded query. A number glued to a short run of letters ("15w"), or followed by a unit ("15 w"), is
 * one term that carries both spellings, because the stored text has no fixed form for it: "15 W" in one
 * column and "15W" in a description are the same power. Queries are the only side that changes, so rows
 * already stored keep working without being recomputed. A number before any other word («42 azul») stays a word of its
 * own: a size and a colour are in different columns.
 */
export function queryTerms(folded: string): QueryTerm[] {
  const words = folded.split(" ").filter((word) => word !== "");
  const terms: QueryTerm[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1];
    const glued = GLUED_QUANTITY.exec(word);
    if (glued) {
      terms.push({ joined: word, split: `${glued[1]} ${glued[2]}` });
    } else if (NUMBER.test(word) && next !== undefined && UNITS.has(next)) {
      terms.push({ joined: word + next, split: `${word} ${next}` });
      i++;
    } else {
      terms.push({ joined: word, split: word });
    }
  }
  return terms;
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
/** Stop words of a question that name a product here: «sin gluten», «sin cable», «no frost». */
const PRODUCT_WORDS = new Set(["sin", "no"]);

/**
 * The words of a folded query that say what is wanted, as a folded query again: punctuation at the edges of a word
 * goes ("(ip44)," is "ip44", while "ab-12" keeps its dash) and so do stop words («de», «para», «que», «the»…), but
 * for «sin» and «no», which in a catalogue are part of what a product is («sin gluten», «no frost»). A
 * query made only of stop words keeps them all: they are then all there is to look for.
 */
export function contentWords(folded: string): string {
  const words = folded
    .split(" ")
    .map((word) => word.replace(EDGE_PUNCTUATION, ""))
    .filter((word) => word !== "");
  const content = words.filter((word) => PRODUCT_WORDS.has(word) || !STOP_WORDS.has(word));
  return (content.length > 0 ? content : words).join(" ");
}

/** The text a row is searched through: the values of its searchable columns, folded, in column order. */
export function searchTextOf(data: Record<string, string>, searchableKeys: readonly string[]): string {
  const parts: string[] = [];
  for (const key of searchableKeys) {
    const value = Object.hasOwn(data, key) ? foldText(data[key] ?? "") : "";
    if (value !== "") parts.push(value);
  }
  return parts.join(" ");
}

/**
 * Text as stored: no NUL (Postgres text cannot hold it) and no lone surrogates (jsonb rejects
 * them). Everything a person or a file gives goes through this before it is compared or written.
 */
export function cleanText(text: string): string {
  return text.replaceAll("\0", "").toWellFormed();
}

/**
 * Bytes of `data` as Postgres writes it (`octet_length(data::text)`), which is the unit of the catalogue's
 * size limit: jsonb puts a space after every colon and comma that `JSON.stringify` does not.
 */
export function storedBytes(data: Readonly<Record<string, string>>): number {
  const entries = Object.keys(data).length;
  return Buffer.byteLength(JSON.stringify(data), "utf8") + Math.max(0, 2 * entries - 1);
}

/** A stable SHA-256 of a row's values: keys sorted, empty values left out. */
export function contentHash(data: Record<string, string>): string {
  const sorted = Object.keys(data)
    .filter((key) => data[key] !== "")
    .toSorted()
    .map((key) => [key, data[key]]);
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/** A value of a row: absent and empty are the same thing. */
export function valueOf(data: Record<string, string>, key: string): string {
  return Object.hasOwn(data, key) ? (data[key] ?? "") : "";
}

/** Only the non-empty values: what is stored in `data`. */
export function compactData(data: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (value !== undefined && value !== "") result[key] = value;
  }
  return result;
}
