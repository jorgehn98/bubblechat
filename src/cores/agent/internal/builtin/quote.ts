/** The most characters of a client-written label that a tool description repeats. */
const MAX_QUOTED_CHARS = 60;
/** The most characters of one quoted label once it is a JSON string: quotes and backslashes in it grow when escaped. */
const MAX_QUOTED_JSON_CHARS = 80;
/** The most client-written labels a tool description lists. */
export const MAX_QUOTED_ITEMS = 20;
/** The most characters of a whole list of labels; the rest of the description is fixed, and `models` caps it at 2000. */
const MAX_LIST_CHARS = 800;
/** Room kept for the tail " and 999 more". */
const TAIL_CHARS = 20;

/**
 * Client-written text as a tool description may repeat it: a JSON string, so it reads as data and not as a
 * sentence, without control, format or line-break characters, cut to 60 characters and then, if escaping made
 * it longer than 80, cut further. A label comes from a person who is not the admin, and the description is
 * read by the model as part of its instructions.
 */
export function quoted(text: string): string {
  const clean = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim().toWellFormed();
  const characters = Array.from(clean).slice(0, MAX_QUOTED_CHARS);
  let json = JSON.stringify(characters.join(""));
  while (json.length > MAX_QUOTED_JSON_CHARS && characters.length > 0) {
    characters.pop();
    json = JSON.stringify(characters.join(""));
  }
  return json;
}

/**
 * Labels quoted and comma-separated: at most 20 and 800 characters in all, whatever the labels are, with how
 * many were left out ("and N more"), so the description that holds them can never pass the limit of `models`.
 */
export function quotedList(labels: readonly string[]): string {
  let text = "";
  let used = 0;
  for (const item of labels.slice(0, MAX_QUOTED_ITEMS).map(quoted)) {
    const next = used === 0 ? item : `${text}, ${item}`;
    if (next.length > MAX_LIST_CHARS - TAIL_CHARS) break;
    text = next;
    used += 1;
  }
  return used < labels.length ? `${text} and ${labels.length - used} more` : text;
}
