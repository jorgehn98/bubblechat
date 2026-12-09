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
    .replace(/\r\n?/g, "\n")
    // Controls except tab and newline (carriage returns are already gone).
    .replace(CONTROL, (char) => (char === "\n" || char === "\t" ? char : ""))
    .replace(INVISIBLE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Characters that are not whitespace: what decides whether a file has text worth indexing. */
export const usefulChars = (text: string): number => text.replace(/\s/g, "").length;

export const hasUsefulText = (text: string): boolean => usefulChars(text) >= MIN_USEFUL_CHARS;

/**
 * Text for the full-text index and the query, the same function for both (KNO-D1): lowercase, no
 * diacritics (NFKD, marks dropped) and single spaces.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Key to compare document names within a bot: NFC, trimmed, lowercase. */
export const nameKeyOf = (name: string): string => name.normalize("NFC").trim().toLowerCase();
