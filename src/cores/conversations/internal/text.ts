import { MAX_VISITOR_TEXT_LENGTH } from "./rules";

/** The visitor's text breaks a rule. The message names the rule, never the text. */
export class InvalidMessageError extends Error {
  readonly code = "conversations.invalid_message";
  constructor(rule: string) {
    super(`Invalid visitor message: ${rule}`);
    this.name = "InvalidMessageError";
  }
}

/**
 * The visitor's text as stored: trimmed, 1 to MAX_VISITOR_TEXT_LENGTH code
 * units, without NUL (Postgres text cannot hold it) or lone surrogates (they
 * would be stored as U+FFFD, so the stored text would differ from the one sent).
 */
export function visitorText(text: unknown): string {
  if (typeof text !== "string") throw new InvalidMessageError("text must be a string");
  if (text.includes("\u0000")) throw new InvalidMessageError("text must not contain NUL characters");
  if (!text.isWellFormed()) throw new InvalidMessageError("text must not contain lone surrogates");
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new InvalidMessageError("text must not be empty");
  if (trimmed.length > MAX_VISITOR_TEXT_LENGTH) {
    throw new InvalidMessageError(`text must be at most ${MAX_VISITOR_TEXT_LENGTH} UTF-16 code units`);
  }
  return trimmed;
}

/** Longest excerpt of a message in a conversation summary, in UTF-16 code units. */
export const EXCERPT_LENGTH = 200;

/** The start of a message for a list: at most EXCERPT_LENGTH code units, never ending inside a surrogate pair. */
export function excerpt(text: string | null): string | null {
  if (text === null || text.length <= EXCERPT_LENGTH) return text;
  let end = EXCERPT_LENGTH;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * The assistant's answer as stored, or null when there is nothing to store: no text, or only spaces.
 * It was already shown to the visitor, so it is repaired, never rejected: NUL
 * is removed and lone surrogates become U+FFFD. A long answer is stored whole: the
 * model's own limit is the only one (CNV-D3).
 */
export function assistantText(text: string, complete: boolean): { text: string; complete: boolean } | null {
  const clean = text.replaceAll("\u0000", "").toWellFormed();
  return clean.trim() === "" ? null : { text: clean, complete };
}