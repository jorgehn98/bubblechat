import { en, type Messages } from "./en";
import { es } from "./es";
import type { Locale } from "./locale";

export type { Messages };

export { defaultLocale, isLocale, LOCALE_COOKIE, locales, resolveLocale, type Locale } from "./locale";
export { isVisitorLanguage, VISITOR_LANGUAGES, type VisitorLanguage } from "./visitor-languages";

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
