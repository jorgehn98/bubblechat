import { MAX_STORED_TEXT_LENGTH } from "../schema";

/** Longest visitor message, in UTF-16 code units (JavaScript `.length`) after `trim()`, as the widget contract says. */
export const MAX_VISITOR_TEXT_LENGTH = 2000;

/** The visitor's text breaks a rule. The message names the rule, never the text. */
export class InvalidMessageError extends Error {
  readonly code = "conversations.invalid_message";
  constructor(rule: string) {
    super(`Invalid visitor message: ${rule}`);
    this.name = "InvalidMessageError";
  }
}

/** The visitor's text as stored: trimmed, 1 to MAX_VISITOR_TEXT_LENGTH code units. */
export function visitorText(text: unknown): string {
  if (typeof text !== "string") throw new InvalidMessageError("text must be a string");
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new InvalidMessageError("text must not be empty");
  if (trimmed.length > MAX_VISITOR_TEXT_LENGTH) {
    throw new InvalidMessageError(`text must be at most ${MAX_VISITOR_TEXT_LENGTH} UTF-16 code units`);
  }
  return trimmed;
}

/**
 * The assistant's answer as stored, or null when there is nothing to store.
 * Over the column's ceiling it is truncated and marked incomplete rather than
 * rejected: the answer was already shown to the visitor and must not be lost.
 */
export function assistantText(text: string, complete: boolean): { text: string; complete: boolean } | null {
  if (text.length === 0) return null;
  if (text.length <= MAX_STORED_TEXT_LENGTH) return { text, complete };
  let end = MAX_STORED_TEXT_LENGTH;
  // A lone high surrogate would be stored as U+FFFD.
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), complete: false };
}