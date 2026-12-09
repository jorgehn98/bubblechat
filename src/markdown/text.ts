import { renderMarkdown } from "./render";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/**
 * What a reader sees of a Markdown text once rendered, as one line of plain text: markers
 * and tags removed, links reduced to their text. For excerpts. Tags are stripped from
 * renderMarkdown's own output, where every "<" of the input is already escaped, and only
 * then is the text unescaped: the result must be rendered as text, never as HTML.
 */
export function markdownText(text: string): string {
  return renderMarkdown(text)
    .replace(/<\/(?:p|li|pre)>|<br>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/\s+/g, " ")
    .trim();
}
