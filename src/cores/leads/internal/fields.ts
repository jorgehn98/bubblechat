import { z } from "zod";

import type { Locale } from "@/platform/i18n";

export const FIELD_TYPES = ["text", "email", "phone", "textarea"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** One field of a bot's contact form. Labels exist for every panel locale; the agent shows the visitor's. */
export interface FormField {
  key: string;
  labels: Record<Locale, string>;
  type: FieldType;
  required: boolean;
}

/** A webhook header as stored: a secret keeps its ciphertext (`valueEnc`), any other its value. */
export interface StoredHeader {
  name: string;
  secret: boolean;
  value?: string;
  valueEnc?: string;
}

export const MAX_FIELDS = 12;
export const MAX_LABEL_CHARS = 60;
export const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** What the first field of every form is, always: the visitor's email is how a lead is found again. */
export const EMAIL_KEY = "email";

export const defaultFields: readonly FormField[] = [
  { key: EMAIL_KEY, labels: { es: "Correo electrónico", en: "Email" }, type: "email", required: true },
];

const labelSchema = z
  .string()
  .trim()
  .min(1, "required")
  .max(MAX_LABEL_CHARS, "too_long")
  // A label reaches the CSV header, the agent's tool description and the screens.
  .refine((label) => !/\p{Cc}/u.test(label) && label.isWellFormed(), "invalid");

const fieldSchema = z.strictObject({
  key: z.string().regex(FIELD_KEY, "invalid"),
  // One entry per panel locale: a missing locale is a missing label, not a fallback.
  labels: z.strictObject({ es: labelSchema, en: labelSchema } satisfies Record<Locale, unknown>),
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
