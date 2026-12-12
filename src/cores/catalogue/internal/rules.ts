import { CATALOGUE_LIMITS } from "./limits";
import { cleanText, compactData, normalizeRef, valueOf } from "./normalize";
import type { CatalogueColumn, ColumnRole } from "./types";

/**
 * Whether a write is refused for the catalogue's size: it leaves more than the limit **and** more than
 * there was. A catalogue already over the limit can still be edited into the same size or a smaller one.
 */
export const exceedsDataLimit = (before: number, after: number): boolean => after > before && after > CATALOGUE_LIMITS.maxDataBytes;

/** Field errors by field name, in the order found. */
export type FieldErrors = Map<string, string>;

/**
 * The values of a row against the catalogue's columns: unknown keys (`unknown_column`), a cell over
 * 5,000 characters or a reference over 200 (`too_long`) and an empty reference (`required`), each
 * on the column key. The data returned is cleaned and holds only non-empty values.
 */
export function checkRowValues(
  columns: readonly CatalogueColumn[],
  refKey: string,
  values: Readonly<Record<string, string>>,
): { data: Record<string, string>; errors: FieldErrors } {
  const known = new Set(columns.map((column) => column.key));
  const errors: FieldErrors = new Map();
  const data: Record<string, string> = {};
  for (const [key, raw] of Object.entries(values)) {
    if (!known.has(key)) {
      errors.set(key, "unknown_column");
      continue;
    }
    const value = cleanText(raw);
    if (value.length > CATALOGUE_LIMITS.maxCellChars) errors.set(key, "too_long");
    data[key] = value;
  }
  const ref = valueOf(data, refKey);
  if (ref.trim() === "") errors.set(refKey, "required");
  else if (ref.length > CATALOGUE_LIMITS.maxRefChars || normalizeRef(ref).length > CATALOGUE_LIMITS.maxRefChars) {
    errors.set(refKey, "too_long");
  }
  return { data: compactData(data), errors };
}

export interface ColumnsUpdate {
  columns: ReadonlyArray<{ key: string; label: string; agentVisible: boolean; searchable: boolean; inList?: boolean; role?: ColumnRole | null }>;
  remove: readonly string[];
  confirmRemove: boolean;
}

/**
 * The columns after an update, or its field errors: `label.<key>` (`required`, `too_long`), `role.<key>`
 * (`duplicate`, a role another column already has) and `remove` (`ref_column`, `confirm_required`). The reference
 * column stays visible, searchable and listed whatever the input says, and has no role. `inList` and `role` left out
 * keep what the column had (null clears the role). Keys the catalogue does not have are `remove: invalid`.
 */
export function applyColumnsUpdate(
  current: readonly CatalogueColumn[],
  refKey: string,
  update: ColumnsUpdate,
): { columns: CatalogueColumn[]; removed: string[]; errors: FieldErrors } {
  const errors: FieldErrors = new Map();
  const known = new Set(current.map((column) => column.key));
  const removed = [...new Set(update.remove)];
  if (removed.some((key) => !known.has(key))) errors.set("remove", "invalid");
  else if (removed.includes(refKey)) errors.set("remove", "ref_column");
  else if (removed.length > 0 && !update.confirmRemove) errors.set("remove", "confirm_required");

  const before = new Map(current.map((column) => [column.key, column]));
  const columns: CatalogueColumn[] = [];
  const roles = new Set<ColumnRole>();
  for (const column of update.columns) {
    const label = cleanText(column.label).trim();
    if (label === "") errors.set(`label.${column.key}`, "required");
    else if (label.length > CATALOGUE_LIMITS.maxLabelChars) errors.set(`label.${column.key}`, "too_long");
    if (removed.includes(column.key)) continue;
    const isRef = column.key === refKey;
    const previous = before.get(column.key);
    const inList = isRef || (column.inList ?? previous?.inList);
    const role = isRef ? undefined : column.role === undefined ? previous?.role : (column.role ?? undefined);
    if (role !== undefined) {
      if (roles.has(role)) errors.set(`role.${column.key}`, "duplicate");
      roles.add(role);
    }
    columns.push({
      key: column.key,
      label,
      agentVisible: isRef || column.agentVisible,
      searchable: isRef || column.searchable,
      ...(inList === undefined ? {} : { inList }),
      ...(role === undefined ? {} : { role }),
    });
  }
  return { columns, removed, errors };
}

/** Where a column's values go in the searched text: the name first, then the listed columns, then the rest. */
const rank = (column: CatalogueColumn) => (column.role === "name" ? 0 : column.inList ? 1 : 2);

/**
 * The columns a row's searched text is built from: searchable and visible to the agent. A column
 * hidden from the agent is never searched, in the panel or by the agent, so a search cannot be used
 * to find out what a hidden column holds (CAT-D9). The name column goes first and the listed ones next
 * (the reference is one), in column order: the text tiers rank by the start of the text (`HEAD_CHARS`),
 * and those columns say what a row is.
 */
export function searchKeys(columns: readonly CatalogueColumn[]): string[] {
  return columns
    .filter((column) => column.searchable && column.agentVisible)
    .toSorted((a, b) => rank(a) - rank(b))
    .map((column) => column.key);
}

/** The same keys, whatever the order. */
export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && new Set(a).size === a.length && b.every((key) => a.includes(key));
}
