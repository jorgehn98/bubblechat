import { MIN_USEFUL_CHARS } from "./limits";

/** UTF-8, strictly, with Windows-1252 as the fallback for files saved by older editors (a BOM is dropped). */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// The zero-width space, the bidi marks and overrides, the word joiner and the BOM only add noise. The joiners
// of emoji sequences and of Persian or Indic scripts (U+200C, U+200D) are not on the list.
const INVISIBLE = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const CONTROL = /\p{Cc}/gu;

/** Canonical form of extracted text: NFC, LF line ends, no control characters, no run of blank lines. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFC")
    // Vertical tab, form feed and NEL also end a line: dropped with the other controls, they would join two words.
    .replace(/\r\n?|[\v\f\u0085]/g, "\n")
    // Controls except tab and newline.
    .replace(CONTROL, (char) => (char === "\n" || char === "\t" ? char : ""))
    .replace(INVISIBLE, "")
    .split("\n")
    .map(trimBlankEnd)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * A line without the spaces and tabs at its end. A loop and not `/[ \t]+$/`: that regex tries every
 * start of a long run of spaces and is quadratic, and this text reaches the main process.
 */
function trimBlankEnd(line: string): string {
  let end = line.length;
  while (end > 0 && (line.charCodeAt(end - 1) === 0x20 || line.charCodeAt(end - 1) === 0x09)) end--;
  return end === line.length ? line : line.slice(0, end);
}

// Bidi marks, embeddings, overrides and isolates (and the Arabic letter mark): a name must read in the order it was written.
const NAME_FORMAT = /[\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * A document name without control characters or invisible formatting. A NUL makes Postgres refuse the
 * row, and the error of the driver carries every parameter of the query, the text included; the rest
 * can make a name look like another. Applied before the name is validated.
 */
export const sanitizeName = (name: string): string => name.replace(CONTROL, "").replace(NAME_FORMAT, "");

/** Characters that are not whitespace: what decides whether a file has text worth indexing. */
export const usefulChars = (text: string): number => text.replace(/\s/g, "").length;

export const hasUsefulText = (text: string): boolean => usefulChars(text) >= MIN_USEFUL_CHARS;

/**
 * Text for the full-text index and the query, the same function for both (KNO-D1): lowercase, no
 * diacritics (NFKD, marks dropped), no soft hyphens and single spaces.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\p{M}\u00AD]/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Key to compare document names within a bot: NFC, trimmed, lowercase. */
export const nameKeyOf = (name: string): string => name.normalize("NFC").trim().toLowerCase();
