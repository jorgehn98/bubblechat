// The languages a bot may offer to the visitors of its widget (BOT-D14). Not the panel's `Locale` (es and en
// only): the panel is not translated into these. Kept free of imports, because the bots schema reads it to
// write its CHECK and client modules may import it without the dictionaries.

/** The closed catalogue, in the order the panel and the widget list them. Adding one is adding its code and its default texts. */
export const VISITOR_LANGUAGES = ["es", "en", "fr", "pt", "de", "it"] as const;
export type VisitorLanguage = (typeof VISITOR_LANGUAGES)[number];

export function isVisitorLanguage(value: unknown): value is VisitorLanguage {
  return typeof value === "string" && (VISITOR_LANGUAGES as readonly string[]).includes(value);
}

/** The catalogue as a SQL array literal, for CHECK constraints: `array['es', 'en', …]::text[]`. */
export const VISITOR_LANGUAGES_SQL = `array[${VISITOR_LANGUAGES.map((language) => `'${language}'`).join(", ")}]::text[]`;