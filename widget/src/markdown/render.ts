// Placeholder until the minimal Markdown renderer lands: escape only.
// Contract: returns an HTML string that is safe to inject with innerHTML.
export function renderMarkdown(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}