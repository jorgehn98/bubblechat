import { DomainError, InvalidInputError } from "@/platform/domain";
import type { Messages } from "@/platform/i18n";

type Texts = Partial<Record<string, string>>;

/** The text of an error code, worded for `field` when the dictionary has a version for it. */
export function errorText(m: Messages, code: string, field?: string): string {
  const forField = field === undefined ? undefined : (m.errors.fields as Partial<Record<string, Texts>>)[field]?.[code];
  return forField ?? (m.errors.codes as Texts)[code] ?? m.errors.generic;
}

export type DescribedError = { fields: Partial<Record<string, string>>; form?: string };

/**
 * Translates a domain error by its codes, never its message. Fields listed in `fields`
 * get their own text (`internalHosts.3` counts as `internalHosts`); a code in `codeFields`
 * (a conflict such as `name_taken`) goes to that field; anything else is one form-level
 * text. Returns null for any other error, which the caller rethrows.
 */
export function describeError(
  m: Messages,
  error: unknown,
  fields: readonly string[] = [],
  codeFields: Partial<Record<string, string>> = {},
): DescribedError | null {
  const result: DescribedError = { fields: {} };
  if (error instanceof InvalidInputError) {
    for (const [path, code] of Object.entries(error.fields)) {
      const field = path.split(".")[0] ?? path;
      if (fields.includes(field)) result.fields[field] ??= errorText(m, code, field);
      else result.form ??= errorText(m, code);
    }
    return result;
  }
  if (error instanceof DomainError) {
    const field = codeFields[error.code];
    if (field === undefined) result.form = errorText(m, error.code);
    else result.fields[field] = errorText(m, error.code, field);
    return result;
  }
  return null;
}