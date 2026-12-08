import { z, type ZodType } from "zod";

// Logs, audit entries and job payloads carry identifiers and codes only, never
// free text: free text is where personal data leaks into places with a longer
// retention or no erasure path.

/** A machine code such as `widget.origin_denied`. */
export const codeSchema = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/, "must be a code (a-z, 0-9, _ . -)");

/**
 * An identifier or short token such as a uuid, `bot_123` or `2026-12`. The
 * pattern only rules out text with spaces and punctuation: it cannot tell an id
 * from personal data without spaces (an email local part, a phone number), so
 * passing ids and nothing else stays the caller's responsibility.
 */
export const idSchema = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, "must be an identifier");

/** A field or key name such as `clientId` or `retention_days`. */
export const fieldNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, "must be a field name");

const idValueSchema = z.union([z.number(), z.boolean(), z.null(), idSchema]);

/** A flat object of identifiers, numbers, booleans and nulls. */
export const idRecordSchema = z
  .record(fieldNameSchema, idValueSchema)
  .refine((record) => Object.keys(record).length <= 32, "must have at most 32 keys");

export type IdRecord = Readonly<Record<string, string | number | boolean | null>>;

/** Thrown when a caller passes something other than ids and codes: a programming error. */
export class InvalidRecordError extends Error {
  constructor(label: string, issues: string[]) {
    super(`Invalid ${label}: ${issues.join("; ")}`);
    this.name = "InvalidRecordError";
  }
}

/** Parses input; the error names paths and rules only, never the rejected values. */
export function parseRecord<T>(schema: ZodType<T>, input: unknown, label: string): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new InvalidRecordError(
    label,
    result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  );
}