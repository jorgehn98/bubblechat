// The locales and how one is picked, apart from the dictionaries: client modules import from here, never from
// the index, which would send both dictionaries to the browser (tests/guardians/client-dictionaries.test.ts).

export const locales = ["es", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "es";

/** Cookie that holds the panel locale chosen by the user. */
export const LOCALE_COOKIE = "bubblechat.locale";

export function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

/**
 * Picks the panel locale: a supported cookie value wins, then the first
 * supported language of Accept-Language by q-value, then the default.
 */
export function resolveLocale({ cookie, acceptLanguage }: { cookie?: string; acceptLanguage?: string }): Locale {
  const fromCookie = cookie?.trim().toLowerCase();
  if (fromCookie && isLocale(fromCookie)) return fromCookie;

  const ranked = (acceptLanguage ?? "")
    .split(",")
    .map((entry, order) => {
      const [tag = "", ...attributes] = entry.trim().split(";");
      const q = attributes.map((attribute) => attribute.trim()).find((attribute) => attribute.startsWith("q="));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return { language: tag.trim().toLowerCase().split("-")[0] ?? "", quality, order };
    })
    .filter((entry) => entry.language && Number.isFinite(entry.quality) && entry.quality > 0)
    .toSorted((a, b) => b.quality - a.quality || a.order - b.order);

  for (const { language } of ranked) if (isLocale(language)) return language;
  return defaultLocale;
}
