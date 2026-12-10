import type { ZodType } from "zod";

/**
 * Errors of core commands and reads. Each carries a stable `code` the panel
 * translates; messages never include input values, which may be personal data.
 */
export class DomainError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = new.target.name;
  }
}

/** The id does not exist or the caller's scope cannot see it: both get this same answer. */
export class NotFoundError extends DomainError {
  constructor() {
    super("not_found");
  }
}

export class ForbiddenError extends DomainError {
  constructor() {
    super("forbidden");
  }
}

/** The command conflicts with the current state, such as a name already taken. */
export class ConflictError extends DomainError {}

/** Invalid fields, each with a code such as `invalid`, `required` or `too_long`. */
export class InvalidInputError extends DomainError {
  constructor(readonly fields: Record<string, string>) {
    super("invalid_input");
  }
}

const issueCode = /^[a-z][a-z_]{0,63}$/;

/**
 * Parses command input. Schemas give their issues a code as the message
 * (`.max(120, "too_long")`); any other issue is reported as `invalid`.
 */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".") || "input";
    fields[field] ??= issueCode.test(issue.message) ? issue.message : "invalid";
  }
  throw new InvalidInputError(fields);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads by id check the format first: a malformed id gets the answer of a missing one, never a database error. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
