import { MAX_HEADER_NAME_CHARS, MAX_HEADER_VALUE_CHARS, MAX_HEADERS } from "@/platform/outbound";

import { FIELD_KEY, MAX_FIELDS, MAX_LABEL_CHARS } from "./fields";
import { MAX_FIELD_CHARS, MAX_TEXTAREA_CHARS } from "./lead-data";

/** What the form and webhook editors may offer: the very constants the core enforces, so they cannot drift. */
export const LEAD_FORM_LIMITS = {
  maxFields: MAX_FIELDS,
  /** A field key must match this. */
  fieldKeyPattern: FIELD_KEY,
  /** Characters of a field label, per language. */
  labelMax: MAX_LABEL_CHARS,
  /** Characters a visitor may give in a text, email or phone field, and in a textarea. */
  fieldValueMax: MAX_FIELD_CHARS,
  textareaValueMax: MAX_TEXTAREA_CHARS,
  maxHeaders: MAX_HEADERS,
  headerNameMax: MAX_HEADER_NAME_CHARS,
  headerValueMax: MAX_HEADER_VALUE_CHARS,
  urlMax: 2048,
} as const;
