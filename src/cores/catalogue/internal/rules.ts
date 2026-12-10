import { CATALOGUE_LIMITS } from "./limits";
import { cleanText, compactData, normalizeRef, valueOf } from "./normalize";
import type { CatalogueColumn } from "./types";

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
  columns: ReadonlyArray<{ key: string; label: string; agentVisible: boolean; searchable: boolean }>;
  remove: readonly string[];
  confirmRemove: boolean;
}

/**
 * The columns after an update, or its field errors: `label.<key>` (`required`, `too_long`) and
 * `remove` (`ref_column`, `confirm_required`). The reference column stays visible and searchable
 * whatever the input says. Keys the catalogue does not have are `remove: invalid`.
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

  const columns: CatalogueColumn[] = [];
  for (const column of update.columns) {
    const label = cleanText(column.label).trim();
    if (label === "") errors.set(`label.${column.key}`, "required");
    else if (label.length > CATALOGUE_LIMITS.maxLabelChars) errors.set(`label.${column.key}`, "too_long");
    if (removed.includes(column.key)) continue;
    const isRef = column.key === refKey;
    columns.push({ key: column.key, label, agentVisible: isRef || column.agentVisible, searchable: isRef || column.searchable });
  }
  return { columns, removed, errors };
}

/**
 * The columns a row's searched text is built from: searchable and visible to the agent. A column
 * hidden from the agent is never searched, in the panel or by the agent, so a search cannot be used
 * to find out what a hidden column holds (CAT-D9).
 */
export function searchKeys(columns: readonly CatalogueColumn[]): string[] {
  return columns.filter((column) => column.searchable && column.agentVisible).map((column) => column.key);
}

/** The same keys, whatever the order. */
export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && new Set(a).size === a.length && b.every((key) => a.includes(key));
}
