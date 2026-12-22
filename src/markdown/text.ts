import { renderMarkdown, unescapeHtml } from "./render";

// Stands for the end of a list item while the tags go. renderMarkdown escapes every "<" of the input,
// so this tag cannot come from the text.
const ITEM_END = "<item-end>";

// Writes the numbers of each rendered <ol> as text, when they are not just 1, 2, 3…: the list starts at another number, one
// of its items sets its own, or the next <ol> does not start again at 1, as it goes on from this one. An empty item is
// dropped, but counts. The renderer never nests an <ol>.
function numberLists(html: string): string {
  const starts = Array.from(html.matchAll(/<ol(?: start="(\d+)")?>/g), (list) => list[1]);
  let at = 0;
  return html.replace(/<ol(?: start="\d+")?>(.*?)<\/ol>/g, (list, items: string) => {
    const start = starts[at++];
    if (!start && !starts[at] && !items.includes("<li value=")) return list;
    let number = Number(start ?? 1);
    return items.replace(/<li(?: value="(\d+)")?>( ?<\/li>)?/g, (_, value: string | undefined, empty: string | undefined) => {
      if (value) number = Number(value);
      const shown = number++;
      return empty ? "" : `${shown}. `;
    });
  });
}

/**
 * What a reader sees of a Markdown text once rendered, as one line of plain text: markers
 * and tags removed, links reduced to their text, paragraphs joined by a space, the cells of a table row by " · " and the items of a
 * list or the rows of a table by "; " (a space when the item already ends in punctuation), so the items do not run into
 * one another. A list keeps its numbers unless they are just 1, 2, 3… and no later list goes on from them. For excerpts. Tags are stripped from renderMarkdown's own output, where every "<" of
 * the input is already escaped, and only then is the text unescaped: the result must be rendered as
 * text, never as HTML.
 */
export function markdownText(text: string): string {
  // Whitespace collapses first: the patterns below look through runs of it, which would be
  // quadratic on a long one (this runs on stored model output).
  const stripped = numberLists(renderMarkdown(text).replace(/\s+/g, " "))
    .replace(/<li> ?<\/li>/g, "")
    .replace(/<\/(?:li|tr)>/g, ITEM_END)
    .replace(/<\/t[hd]>(?=<t[hd][ >])/g, " · ")
    .replace(/<div class="md-table">/g, " ")
    .replace(/<\/(?:p|pre)>|<br>/g, " ")
    .replace(/<(?!item-end>)[^>]*>/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/(?:<item-end> ?){2,}/g, ITEM_END)
    .replace(/([.;:!?…])? ?<item-end> ?(?=\S)/g, (_, mark: string | undefined) => (mark ? `${mark} ` : "; "))
    .replaceAll(ITEM_END, "");
  return unescapeHtml(stripped).trim();
}

// The link or image a cut left open at the end of a text: "[text", "[text](https://exam" or "![text]".
const CUT_LINK = /!?\[([^[\]]*)(?:\]\([^()\s]*)?$|!\[([^[\]]*)\]$/;

/** `markdownText` of the start of a longer text: a link or an image cut in the middle keeps its text and loses its markup. */
export const markdownExcerpt = (text: string): string =>
  markdownText(text.replace(CUT_LINK, (_, open: string | undefined, closed: string | undefined) => open ?? closed ?? ""));
