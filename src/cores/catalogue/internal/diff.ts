import { createHash } from "node:crypto";

import { CATALOGUE_LIMITS } from "./limits";
import { compactData, compactRef, contentHash, normalizeRef, searchTextOf, storedBytes, valueOf } from "./normalize";
import { derivedKeysOf, derivedOf, needsRoles, proposeRoles, type DerivedKeys } from "./roles";
import { searchKeys } from "./rules";
import { STAGED_ERRORS, type CatalogueColumn, type ImportOptions } from "./types";

/** A row of the catalogue that a row of the file matches by reference. `data` is only loaded when the file lacks some column (the hash decides otherwise). */
export interface StoredMatch {
  id: string;
  contentHash: string;
  /** `storedBytes` of its data. */
  bytes: number;
  data: Record<string, string> | null;
}

/** A row ready to be written. */
export interface RowWrite {
  ref: string;
  refNorm: string;
  refCompact: string;
  data: Record<string, string>;
  contentHash: string;
  searchText: string;
  /** Numeric text, from the price column (CAT-D19). */
  price: string | null;
  categoryNorm: string | null;
}

const lower = (text: string) => text.toLowerCase();

/** The column key each file header writes to: an existing column that differs only in case, else the header itself. */
export function targetKeys(headers: readonly string[], columns: readonly CatalogueColumn[]): string[] {
  const byLower = new Map(columns.map((column) => [lower(column.key), column.key]));
  return headers.map((header) => byLower.get(lower(header)) ?? header);
}

/** The key of the reference column among the targets: `refColumn` names a header or an existing key. Undefined when the file lacks it. */
export function refTarget(headers: readonly string[], targets: readonly string[], refColumn: string): string | undefined {
  const index = headers.indexOf(refColumn);
  return index >= 0 ? targets[index] : targets.find((target) => target === refColumn);
}

/** True when the file has every column of the catalogue: then a row's hash alone says whether it changed. */
export function coversColumns(columns: readonly CatalogueColumn[], targets: readonly string[]): boolean {
  const present = new Set(targets);
  return columns.every((column) => present.has(column.key));
}

/** The index in the header of the reference column, or -1 when the file lacks it. */
export function refIndexOf(headers: readonly string[], columns: readonly CatalogueColumn[], refColumn: string): number {
  const targets = targetKeys(headers, columns);
  const key = refTarget(headers, targets, refColumn);
  return key === undefined ? -1 : targets.indexOf(key);
}

export const refLabel = (ref: string) => (ref.length > 60 ? `${ref.slice(0, 60)}…` : ref);

/** What a reference longer than the limit is staged as: it can never match a stored one, but two equal ones still repeat. */
const LONG_REF_PREFIX = "\ufdd0long:";

/**
 * What a line of the file is by its reference: no reference (it is ignored), a reference over the limit or
 * more cells than the header (each blocks applying) or an ordinary candidate. `norm` is what is compared.
 */
export function classifyRow(cells: readonly string[], refIndex: number, headerCount: number): { norm: string | null; err: number | null } {
  const ref = cells[refIndex] ?? "";
  if (ref.trim() === "") return { norm: null, err: null };
  const norm = normalizeRef(ref);
  if (ref.length > CATALOGUE_LIMITS.maxRefChars || norm.length > CATALOGUE_LIMITS.maxRefChars) {
    const key = norm.length > CATALOGUE_LIMITS.maxRefChars ? LONG_REF_PREFIX + createHash("sha256").update(norm).digest("hex") : norm;
    return { norm: key, err: STAGED_ERRORS.refTooLong };
  }
  return { norm, err: cells.length > headerCount ? STAGED_ERRORS.columnCount : null };
}

/** What an import does to the columns, fixed for the whole file. */
export interface DiffSetup {
  headers: readonly string[];
  options: ImportOptions;
  targets: string[];
  refKey: string;
  refIndex: number;
  covers: boolean;
  newColumns: string[];
  missingColumns: string[];
  /** The columns taken out of every row (`removeMissingColumns`). */
  removed: ReadonlySet<string>;
  /** The columns the catalogue has after applying, the ones its rows are searched through and where their price and category come from. */
  columns: CatalogueColumn[];
  searchable: string[];
  derived: DerivedKeys;
  /** This import gives the catalogue its roles (its first import, or one of a catalogue from before 1.0.6). */
  proposesRoles: boolean;
}

/** Throws when the reference column is not in the file (the caller checks first). */
export function setupDiff(columns: readonly CatalogueColumn[], headers: readonly string[], options: ImportOptions): DiffSetup {
  const targets = targetKeys(headers, columns);
  const refKey = refTarget(headers, targets, options.refColumn);
  if (refKey === undefined) throw new Error("diffImport: the reference column is not in the file");
  const existing = new Set(columns.map((column) => column.key));
  const present = new Set(targets);
  const newColumns = [...present].filter((key) => !existing.has(key));
  const missingColumns = columns.map((column) => column.key).filter((key) => !present.has(key));
  const removed = options.removeMissingColumns ? new Set(missingColumns) : new Set<string>();
  // A first import, or a catalogue from before 1.0.6: the columns get their roles now (CAT-D19).
  const proposesRoles = columns.length === 0 || needsRoles(columns);
  const kept: CatalogueColumn[] = [
    ...columns.filter((column) => !removed.has(column.key)),
    ...newColumns.map((key) => ({ key, label: key, agentVisible: true, searchable: true, ...(proposesRoles ? {} : { inList: false }) })),
  ].map((column) => (column.key === refKey ? { ...column, agentVisible: true, searchable: true } : column));
  const finalColumns = proposesRoles ? proposeRoles(kept, refKey) : kept;
  return {
    headers,
    options,
    targets,
    refKey,
    refIndex: targets.indexOf(refKey),
    covers: coversColumns(columns, targets),
    newColumns,
    missingColumns,
    removed,
    columns: finalColumns,
    searchable: searchKeys(finalColumns),
    derived: derivedKeysOf(finalColumns),
    proposesRoles,
  };
}

export type RowPlan =
  | { action: "insert"; write: RowWrite }
  | { action: "update"; write: RowWrite; /** What the row weighed before, once the removed columns are out of it. */ oldBytes: number }
  | { action: "unchanged" };

/** What a row of the file does to the catalogue row it matches (none: it is new). The data of the match is needed when the file lacks a column. */
export function planRow(setup: DiffSetup, cells: readonly string[], stored: StoredMatch | undefined): RowPlan {
  const { targets, refKey, covers, removed } = setup;
  const fileData: Record<string, string> = {};
  targets.forEach((target, index) => {
    fileData[target] = cells[index] ?? "";
  });
  const ref = fileData[refKey] as string;
  const norm = normalizeRef(ref);
  const toWrite = (data: Record<string, string>): RowWrite => ({
    ref,
    refNorm: norm,
    refCompact: compactRef(ref),
    data,
    contentHash: contentHash(data),
    searchText: searchTextOf(data, setup.searchable),
    ...derivedOf(data, setup.derived),
  });
  if (!stored) return { action: "insert", write: toWrite(compactData(fileData)) };
  const storedData = (): Record<string, string> => {
    if (stored.data === null) throw new Error("diffImport: a row without data was given although the file does not cover every column");
    return stored.data;
  };
  const unchanged = covers ? contentHash(fileData) === stored.contentHash : targets.every((target) => valueOf(storedData(), target) === fileData[target]);
  // A row the file leaves as it is keeps its values; the columns being removed are taken out of every row,
  // this one included, by the caller after writing (rewriteRows).
  if (unchanged) return { action: "unchanged" };
  const base = covers ? {} : { ...storedData() };
  for (const key of removed) delete base[key];
  for (const target of targets) {
    const value = fileData[target] as string;
    if (value === "") delete base[target];
    else base[target] = value;
  }
  return { action: "update", write: toWrite(base), oldBytes: bytesWithout(stored, removed) };
}

/** What a catalogue row weighs once the columns being removed are out of it. */
export function bytesWithout(stored: StoredMatch, removed: ReadonlySet<string>): number {
  if (removed.size === 0) return stored.bytes;
  return storedBytes(Object.fromEntries(Object.entries(stored.data ?? {}).filter(([key]) => !removed.has(key))));
}
