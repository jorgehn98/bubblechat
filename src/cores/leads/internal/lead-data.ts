import { EMAIL_KEY, type FormField } from "./fields";

export const MAX_FIELD_CHARS = 500;
export const MAX_TEXTAREA_CHARS = 2000;
const MAX_EMAIL_CHARS = 254;

// The HTML living standard's address grammar, with a dot required in the domain: "ana@localhost" is not a contact.
const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

// Control characters other than tab and line breaks never belong to a contact; a NUL would also make Postgres refuse the row.
const CONTROL_EXCEPT_BREAKS = /(?![\t\n\r])\p{Cc}/u;
const CONTROL = /\p{Cc}/u;

/**
 * A phone as `+` and 6 to 20 digits: spaces, dashes, dots and parentheses go, and a leading `00` is the
 * international prefix. Without `+` or `00` the country is unknown, so the number is refused (LED-D6).
 */
export function normalizePhone(raw: string): string | null {
  const stripped = raw.replace(/[\s\-.()]/g, "");
  const international = stripped.startsWith("00") ? `+${stripped.slice(2)}` : stripped;
  return /^\+[0-9]{6,20}$/.test(international) ? international : null;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export type LeadData =
  | { ok: true; data: Record<string, string>; emailNorm: string; phoneNorm: string | null }
  | { ok: false; errors: Record<string, string> };

/**
 * Checks the visitor's values against the form: keys the form does not define are dropped, an absent
 * or blank value is missing, and each error is a code by field key (`required`, `invalid`, `too_long`),
 * never the value. A phone is stored normalised, an email as typed (trimmed).
 */
export function validateLeadData(fields: readonly FormField[], input: Record<string, unknown>): LeadData {
  const data: Record<string, string> = {};
  const errors: Record<string, string> = {};
  let phoneNorm: string | null = null;
  for (const field of fields) {
    const raw: unknown = Object.hasOwn(input, field.key) ? input[field.key] : undefined;
    if (raw === undefined || raw === null) {
      if (field.required) errors[field.key] = "required";
      continue;
    }
    if (typeof raw !== "string" || !raw.isWellFormed()) {
      errors[field.key] = "invalid";
      continue;
    }
    const value = raw.trim();
    if (value === "") {
      if (field.required) errors[field.key] = "required";
      continue;
    }
    const limit = field.type === "textarea" ? MAX_TEXTAREA_CHARS : MAX_FIELD_CHARS;
    if (value.length > limit) {
      errors[field.key] = "too_long";
    } else if ((field.type === "textarea" ? CONTROL_EXCEPT_BREAKS : CONTROL).test(value)) {
      errors[field.key] = "invalid";
    } else if (field.type === "email") {
      if (value.length > MAX_EMAIL_CHARS || !EMAIL.test(value)) errors[field.key] = "invalid";
      else data[field.key] = value;
    } else if (field.type === "phone") {
      const phone = normalizePhone(value);
      if (phone === null) errors[field.key] = "invalid";
      else {
        data[field.key] = phone;
        // The first phone is the lead's own column; a person search reads the others from the data (LED-D18).
        phoneNorm ??= phone;
      }
    } else {
      data[field.key] = value;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  // The form always has its email field, required: a missing one is a corrupt form, not the visitor's mistake.
  const email = data[EMAIL_KEY];
  if (email === undefined) return { ok: false, errors: { [EMAIL_KEY]: "required" } };
  return { ok: true, data, emailNorm: normalizeEmail(email), phoneNorm };
}
