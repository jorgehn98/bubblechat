import { DomainError, InvalidInputError } from "@/platform/domain";
import type { Messages } from "@/platform/i18n";

type Texts = Partial<Record<string, string>>;

/** A table's entry, only when it is its own: a code can come from a URL (`?problem=`), and "constructor" is not one. */
const own = <T>(table: Partial<Record<string, T>> | undefined, key: string): T | undefined =>
  table !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;

/** The text of an error code, worded for `field` when the dictionary has a version for it. */
export function errorText(m: Messages, code: string, field?: string): string {
  const forField = field === undefined ? undefined : own(own(m.errors.fields as Partial<Record<string, Texts>>, field), code);
  return forField ?? own(m.errors.codes as Texts, code) ?? m.errors.generic;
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
/** Where a core error path shows in a template: the key of its error entry, and the dictionary field whose wording applies when that differs from the key. */
export type ErrorTarget = { key: string; wording?: string };

/**
 * describeError for editors that report each error under its full path (`texts.es.aiNotice`,
 * `poweredBy.url`), where describeError would cut it at the first dot. `target` maps a core
 * path to the template's entry; a path it does not know goes to the form-level text, so no
 * error is lost. Other domain errors are described as describeError does.
 */
export function describePathErrors(
  m: Messages,
  error: unknown,
  target: (path: string) => ErrorTarget | undefined,
  codeFields: Partial<Record<string, string>> = {},
): DescribedError | null {
  if (!(error instanceof InvalidInputError)) return describeError(m, error, [], codeFields);
  const result: DescribedError = { fields: {} };
  for (const [path, code] of Object.entries(error.fields)) {
    const found = target(path);
    if (found === undefined) result.form ??= errorText(m, code);
    else result.fields[found.key] ??= errorText(m, code, found.wording ?? found.key);
  }
  return result;
}
