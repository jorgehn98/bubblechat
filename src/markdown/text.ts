import { renderMarkdown, unescapeHtml } from "./render";

// Stands for the end of a list item while the tags go. renderMarkdown escapes every "<" of the input,
// so this tag cannot come from the text.
const ITEM_END = "<item-end>";

/**
 * What a reader sees of a Markdown text once rendered, as one line of plain text: markers
 * and tags removed, links reduced to their text, paragraphs joined by a space, the cells of a table row by " · " and the items of a
 * list or the rows of a table by "; " (a space when the item already ends in punctuation), so the items do not run into
 * one another. For excerpts. Tags are stripped from renderMarkdown's own output, where every "<" of
 * the input is already escaped, and only then is the text unescaped: the result must be rendered as
 * text, never as HTML.
 */
export function markdownText(text: string): string {
  const stripped = renderMarkdown(text)
    .replace(/<li>\s*<\/li>/g, "")
    .replace(/<\/(?:li|tr)>/g, ITEM_END)
    .replace(/<\/t[hd]>(?=<t[hd][ >])/g, " · ")
    .replace(/<\/(?:p|pre)>|<br>/g, " ")
    .replace(/<(?!item-end>)[^>]*>/g, "")
    .replace(/([.;:!?…])?\s*<item-end>\s*(?=\S)/g, (_, mark: string | undefined) => (mark ? `${mark} ` : "; "))
    .replaceAll(ITEM_END, "");
  return unescapeHtml(stripped).replace(/\s+/g, " ").trim();
}