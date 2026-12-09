import { en, type Messages } from "./en";
import { es } from "./es";

export const locales = ["es", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "es";

/** Cookie that holds the panel locale chosen by the user. */
export const LOCALE_COOKIE = "bubblechat.locale";

export type { Messages };

export {
  auditActionLabel,
  coreLabel,
  eventCores,
  eventLabel,
  subjectTypeLabel,
  subjectTypes,
} from "./activity-labels";

const dictionaries: Record<Locale, Messages> = { es, en };

/** The whole dictionary of a locale, for templates that take their texts as one object. */
export function dictionary(locale: Locale): Messages {
  return dictionaries[locale];
}

/** `forms.one` or `forms.other` by the locale's plural rules, with `{count}` formatted for the locale. */
export function plural(locale: Locale, forms: { one: string; other: string }, count: number): string {
  const form = new Intl.PluralRules(locale).select(count) === "one" ? forms.one : forms.other;
  return form.replaceAll("{count}", new Intl.NumberFormat(locale).format(count));
}

/** Dotted paths to the strings of a dictionary, such as `actions.save`. */
type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageKey = Leaves<Messages>;

/** The message for `key`, with `{name}` placeholders replaced by `params`; unknown placeholders are kept. */
export function t(locale: Locale, key: MessageKey, params?: Record<string, string | number>): string {
  let node: unknown = dictionaries[locale];
  for (const part of key.split(".")) node = (node as Record<string, unknown>)[part];
  const message = node as string;
  if (!params) return message;
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}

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