import { MAX_TOOL_DESCRIPTION_CHARS } from "@/cores/models";

/** The most characters of a client-written label that a tool description repeats. */
const MAX_QUOTED_CHARS = 60;
/** The most characters of one quoted label once it is a JSON string: quotes and backslashes in it grow when escaped. */
const MAX_QUOTED_JSON_CHARS = 80;
/** The most client-written labels a tool description lists. */
export const MAX_QUOTED_ITEMS = 20;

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

/** What a list says of the labels it left out. */
const tail = (left: number, listed: number) => (left === 0 ? "" : listed === 0 ? `${left} columns` : ` and ${left} more`);

/**
 * Labels quoted and comma-separated, at most 20 and `maxChars` characters in all with what it says of the ones left out
 * ("and N more", or "N columns" when none fits), whatever the labels are: the caller gives it what the rest of the
 * description leaves of the limit of `models` (`withList`), so the description that holds it can never pass it.
 */
export function quotedList(labels: readonly string[], maxChars: number): string {
  let text = "";
  let used = 0;
  for (const item of labels.slice(0, MAX_QUOTED_ITEMS).map(quoted)) {
    const next = used === 0 ? item : `${text}, ${item}`;
    if (next.length + tail(labels.length - used - 1, used + 1).length > maxChars) break;
    text = next;
    used += 1;
  }
  const left = tail(labels.length - used, used);
  return text.length + left.length <= maxChars ? text + left : text;
}

/**
 * A tool description with a list of client-written labels between `before` and `after`: the list gets what they leave of
 * the most characters `models` takes in a description (a tool with a longer one is refused, and the bot fails every turn).
 */
export function withList(before: string, labels: readonly string[], after: string): string {
  return before + quotedList(labels, MAX_TOOL_DESCRIPTION_CHARS - before.length - after.length) + after;
}
