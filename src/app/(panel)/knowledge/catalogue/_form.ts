import { ImportFileError, type CatalogueColumn, type ColumnRole, type ImportOptions } from "@/cores/catalogue";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "@/platform/domain";
import type { Messages } from "@/platform/i18n";
import { decodeKey } from "@/ui/templates/catalogue/column-field";

import { describeError, errorText } from "../../_errors";

const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");
/** A column's key: the forms send it encoded (`encodeKey`). */
const keyOf = (value: FormDataEntryValue | null): string => decodeKey(text(value));
/** A text with its line breaks as LF: a form sends every one as CR LF. */
const linesOf = (value: string): string => value.replace(/\r\n?/g, "\n");
const ROLES = ["name", "price", "category"] as const satisfies readonly ColumnRole[];

/**
 * The row editor posts one `col.<key>` field per column; the bot and the row come bound, not from the form. A cell
 * goes back to LF, or saving a row would change, and lengthen, the cells nobody touched.
 */
export function rowValues(formData: FormData): Record<string, string> {
  // fromEntries defines own properties: a column called __proto__ stays a column.
  return Object.fromEntries(
    [...formData].flatMap(([name, value]) => (name.startsWith("col.") && typeof value === "string" ? [[decodeKey(name.slice("col.".length)), linesOf(value)]] : [])),
  );
}

/**
 * The columns dialog posts `key` once per column in display order, `label.<key>`, the keys
 * ticked in `agentVisible`, `searchable`, `inList` and `remove`, and the key chosen in
 * `role.name`, `role.price` and `role.category` (empty for none). The reference column's boxes
 * are disabled, so they are not posted: it is always visible to the agent, searchable and listed.
 * `twoRoles` lists the columns chosen in more than one role selector: a column holds one role, and
 * taking either would drop the other without a word. `roles` is what each selector posted, which the
 * columns cannot hold then: the dialog shows it back after a refusal.
 */
export function columnsInput(
  formData: FormData,
  refKey: string | null,
): {
  columns: Array<Omit<CatalogueColumn, "role"> & { role: ColumnRole | null }>;
  remove: string[];
  confirmRemove: boolean;
  twoRoles: string[];
  roles: Record<ColumnRole, string>;
} {
  const ticked = (name: string) => new Set(formData.getAll(name).map(keyOf));
  const visible = ticked("agentVisible");
  const searchable = ticked("searchable");
  const listed = ticked("inList");
  const chosen = ROLES.map((role) => keyOf(formData.get(`role.${role}`)));
  const roleOf = (key: string) => ROLES.find((_, index) => chosen[index] === key) ?? null;
  const twoRoles = [...new Set(chosen.filter((key, index) => key !== "" && chosen.indexOf(key) !== index))];
  return {
    columns: formData.getAll("key").map((entry) => {
      const key = keyOf(entry);
      const isRef = key === refKey;
      return {
        key,
        label: linesOf(text(formData.get(`label.${text(entry)}`))),
        agentVisible: isRef || visible.has(key),
        searchable: isRef || searchable.has(key),
        inList: isRef || listed.has(key),
        role: isRef ? null : roleOf(key),
      };
    }),
    remove: [...ticked("remove")],
    confirmRemove: formData.get("confirmRemove") === "on",
    twoRoles,
    roles: { name: chosen[0] ?? "", price: chosen[1] ?? "", category: chosen[2] ?? "" },
  };
}

/** The import options as the preview's forms post them (checkboxes post "on" only while ticked). */
export function importOptions(formData: FormData): ImportOptions {
  return {
    refColumn: keyOf(formData.get("refColumn")),
    deleteMissingRows: formData.get("deleteAbsent") === "on",
    removeMissingColumns: formData.get("removeMissingColumns") === "on",
  };
}

export type KeyedErrors = { fields: Record<string, string>; form?: string };

/**
 * Core errors by column key. A field error is keyed by the column's key or, for `label.<key>`, by
 * the key after the prefix; a key can hold dots, so it is matched whole and never split. Anything
 * else (a code of the dialog's `remove` field, a conflict) is one form-level text. Null for an
 * error the screen does not describe: the caller rethrows it.
 */
export function describeKeyedErrors(m: Messages, error: unknown, keys: ReadonlySet<string>, prefix = ""): KeyedErrors | null {
  if (!(error instanceof InvalidInputError)) {
    const described = describeError(m, error);
    return described === null ? null : { fields: {}, form: described.form };
  }
  const result: KeyedErrors = { fields: {} };
  for (const [path, code] of Object.entries(error.fields)) {
    const key = prefix !== "" && path.startsWith(prefix) ? path.slice(prefix.length) : path;
    if (keys.has(key)) result.fields[key] ??= errorText(m, code);
    else result.form ??= errorText(m, code);
  }
  return result;
}

/**
 * The code a refused command leaves in `?problem=` of the page it goes back to, or null for an
 * error nobody expects (rethrown). The page shows the dictionary's text of the code.
 */
export function problemOf(error: unknown): string | null {
  if (error instanceof InvalidInputError) {
    if ("confirmLargeDelete" in error.fields) return "confirm_delete";
    if ("refColumn" in error.fields) return "ref_column_invalid";
    return "invalid_input";
  }
  // A review of the prepared file can find it no longer fits the catalogue (its reference column is
  // gone, or the new columns would pass 60): the file error's code, which the dictionary words.
  if (error instanceof ImportFileError) return error.code;
  if (error instanceof NotFoundError || error instanceof ForbiddenError) return error.code;
  if (error instanceof ConflictError) return error.code;
  return null;
}
