import { z } from "zod";

import type { Locale } from "@/platform/i18n";
import { VISITOR_LANGUAGES, type VisitorLanguage } from "@/platform/i18n/visitor-languages";

export const FIELD_TYPES = ["text", "email", "phone", "textarea"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/**
 * A field's labels: one for every panel locale (the panel and the CSV use them) and, optionally, one for each other
 * visitor language, required when the bot offers it (LED-D3).
 */
export type FieldLabels = Record<Locale, string> & Partial<Record<VisitorLanguage, string>>;

/** One field of a bot's contact form. The agent shows the visitor the label of their language (`visitorLabel`). */
export interface FormField {
  key: string;
  labels: FieldLabels;
  type: FieldType;
  required: boolean;
}

export const MAX_FIELDS = 12;
export const MAX_LABEL_CHARS = 60;
export const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** What the first field of every form is, always: the visitor's email is how a lead is found again. */
export const EMAIL_KEY = "email";

/** The email field's own label in every visitor language: what a form that has none for a language shows. */
export const EMAIL_LABELS: Readonly<Record<VisitorLanguage, string>> = {
  es: "Correo electrónico",
  en: "Email",
  fr: "Adresse e-mail",
  pt: "Endereço de email",
  de: "E-Mail-Adresse",
  it: "Indirizzo email",
};

export const defaultFields: readonly FormField[] = [{ key: EMAIL_KEY, labels: { ...EMAIL_LABELS }, type: "email", required: true }];

/** The visitor languages a form may hold labels for beyond the panel's two, which are always required. */
export const EXTRA_LABEL_LANGUAGES = VISITOR_LANGUAGES.filter((language): language is Exclude<VisitorLanguage, Locale> => language !== "es" && language !== "en");

/**
 * The label the visitor sees: the field's own in their language, then (for the email field) its built-in one, then
 * the label of the bot's default language, then the English one, which every field has (LED-D3).
 */
export function visitorLabel(field: Pick<FormField, "key" | "labels">, language: string, defaultLanguage: VisitorLanguage): string {
  const own = (code: string): string | undefined => (Object.hasOwn(field.labels, code) ? field.labels[code as VisitorLanguage] : undefined);
  const builtin = field.key === EMAIL_KEY && Object.hasOwn(EMAIL_LABELS, language) ? EMAIL_LABELS[language as VisitorLanguage] : undefined;
  return own(language) ?? builtin ?? own(defaultLanguage) ?? field.labels.en;
}

const labelSchema = z
  .string()
  .trim()
  .min(1, "required")
  .max(MAX_LABEL_CHARS, "too_long")
  // A label reaches the CSV header, the agent's tool description and the screens.
  .refine((label) => !/\p{Cc}/u.test(label) && label.isWellFormed(), "invalid");

const fieldSchema = z.strictObject({
  // `constructor` fits the pattern, but every object has one: a contact without the field would seem to have it.
  key: z.string().regex(FIELD_KEY, "invalid").refine((key) => !(key in Object.prototype), "invalid"),
  // One entry per panel locale: a missing locale is a missing label, not a fallback. The other visitor languages are
  // optional here; `defineForm` requires those the bot offers.
  labels: z.strictObject({
    es: labelSchema,
    en: labelSchema,
    ...(Object.fromEntries(EXTRA_LABEL_LANGUAGES.map((language) => [language, labelSchema.optional()])) as Record<
      (typeof EXTRA_LABEL_LANGUAGES)[number],
      z.ZodOptional<typeof labelSchema>
    >),
  }),
  type: z.enum(FIELD_TYPES),
  required: z.boolean(),
});

export const defineFormSchema = z.strictObject({
  enabled: z.boolean(),
  fields: z
    .array(fieldSchema)
    .max(MAX_FIELDS, "too_many")
    .superRefine((fields, context) => {
      const seen = new Set<string>();
      fields.forEach(({ key }, index) => {
        if (seen.has(key)) context.addIssue({ code: "custom", message: "duplicate", path: [index, "key"] });
        seen.add(key);
      });
      // Rejected rather than added: the editor shows the fixed email field, so a caller without it is wrong.
      const [first] = fields;
      if (first?.key !== EMAIL_KEY) return context.addIssue({ code: "custom", message: "email_first", path: [] });
      if (first.type !== "email") context.addIssue({ code: "custom", message: "email_type", path: [0, "type"] });
      if (!first.required) context.addIssue({ code: "custom", message: "email_required", path: [0, "required"] });
    }),
});

export type DefineFormInput = z.input<typeof defineFormSchema>;

/**
 * The paths of the labels a form lacks for the languages the bot offers, beyond the panel's two (which the schema
 * already requires): `fields.<i>.labels.<language>` with `required`.
 */
export function missingLabels(fields: readonly Pick<FormField, "labels">[], languages: readonly VisitorLanguage[]): Record<string, string> {
  const missing: Record<string, string> = {};
  fields.forEach((field, index) => {
    for (const language of EXTRA_LABEL_LANGUAGES) {
      if (languages.includes(language) && field.labels[language] === undefined) missing[`fields.${index}.labels.${language}`] = "required";
    }
  });
  return missing;
}

/** A field as read: the email field also carries its built-in label for each language it has none of its own for. */
export function withBuiltinLabels<T extends Pick<FormField, "key" | "labels">>(field: T): T {
  return field.key === EMAIL_KEY ? { ...field, labels: { ...EMAIL_LABELS, ...field.labels } } : field;
}
