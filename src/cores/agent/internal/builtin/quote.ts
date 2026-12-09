/** The most characters of a client-written label that a tool description repeats. */
const MAX_QUOTED_CHARS = 60;
/** The most client-written labels a tool description lists. */
export const MAX_QUOTED_ITEMS = 20;

/**
 * Client-written text as a tool description may repeat it: a JSON string, so it reads as data and not as a
 * sentence, without control, format or line-break characters and cut to 60 characters. A label comes from
 * a person who is not the admin, and the description is read by the model as part of its instructions.
 */
export function quoted(text: string): string {
  const clean = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
  return JSON.stringify(Array.from(clean).slice(0, MAX_QUOTED_CHARS).join(""));
}

/** At most 20 labels, quoted and comma-separated, with how many were left out. */
export function quotedList(labels: readonly string[]): string {
  const shown = labels.slice(0, MAX_QUOTED_ITEMS).map(quoted).join(", ");
  return labels.length > MAX_QUOTED_ITEMS ? `${shown} and ${labels.length - MAX_QUOTED_ITEMS} more` : shown;
}
