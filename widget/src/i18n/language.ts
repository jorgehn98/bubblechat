const primarySubtag = (tag: string) => tag.toLowerCase().split("-")[0];

/**
 * Fits a BCP 47 candidate to the languages an appearance supports: exact match
 * (case-insensitive), then the same primary subtag, else the first supported one.
 */
export function pickLanguage(candidate: string, supported: readonly string[]): string | undefined {
  const wanted = candidate.trim().replaceAll("_", "-").toLowerCase();
  return (
    supported.find((tag) => tag.toLowerCase() === wanted) ??
    supported.find((tag) => primarySubtag(tag) === primarySubtag(wanted)) ??
    supported[0]
  );
}
