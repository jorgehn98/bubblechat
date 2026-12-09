import { createHash } from "node:crypto";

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
