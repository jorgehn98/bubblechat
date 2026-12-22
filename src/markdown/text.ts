import { renderMarkdown, unescapeHtml } from "./render";

// Stands for the end of a list item while the tags go. renderMarkdown escapes every "<" of the input,
// so this tag cannot come from the text.
const ITEM_END = "<item-end>";

/**
 * What a reader sees of a Markdown text once rendered, as one line of plain text: markers
 * and tags removed, links reduced to their text, paragraphs joined by a space, the cells of a table row by " · " and the items of a
 * list or the rows of a table by "; " (a space when the item already ends in punctuation), so the items do not run into
 * one another. An item keeps its number only when its place in the list does not give it ("31. Dezember"). For excerpts. Tags are stripped from renderMarkdown's own output, where every "<" of
 * the input is already escaped, and only then is the text unescaped: the result must be rendered as
 * text, never as HTML.
 */
export function markdownText(text: string): string {
  // Whitespace collapses first: the patterns below look through runs of it, which would be
  // quadratic on a long one (this runs on stored model output).
  const stripped = renderMarkdown(text)
    .replace(/\s+/g, " ")
    .replace(/<ol start="(\d+)"><li>/g, '<li value="$1">')
    .replace(/<li(?: value="\d+")?> ?<\/li>/g, "")
    .replace(/<li value="(\d+)">/g, "$1. ")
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
