/** The most candidates `/config` takes in `lang` (docs/widget-api.md). */
export const MAX_CANDIDATES = 8;

/**
 * The language tags to offer the server, most wanted first: trimmed, without empty ones or repeats
 * (in any case), at most MAX_CANDIDATES. The server picks the first that fits the bot's languages.
 */
export function languageCandidates(tags: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const raw of tags) {
    const tag = raw?.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    candidates.push(tag);
  }
  return candidates.slice(0, MAX_CANDIDATES);
}

/** What the page says it is written in, then what the browser prefers. */
export function requestedLanguages(doc: Document = document, nav: Navigator = navigator): string[] {
  const browser = nav.languages?.length ? nav.languages : [nav.language];
  return languageCandidates([doc.documentElement.lang, ...browser]);
}
