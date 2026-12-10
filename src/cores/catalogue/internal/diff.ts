import { CATALOGUE_LIMITS, LARGE_DELETE_PERCENT } from "./limits";
import { compactData, compactRef, contentHash, normalizeRef, searchTextOf, storedBytes, valueOf } from "./normalize";
import { searchKeys } from "./rules";
import type { CatalogueColumn, ImportCounts, ImportLineError, ImportOptions } from "./types";

/** A row of the catalogue as the diff needs it. `data` may be null when the file covers every column (the hash decides). */
export interface CurrentRow {
  id: string;
  refNorm: string;
  contentHash: string;
  /** `storedBytes` of its data, which is not always loaded. */
  bytes: number;
  data: Record<string, string> | null;
}

export interface FileRow {
  /** 1-based physical line of the record. */
  line: number;
  cells: string[];
}

/** A row ready to be written. */
export interface RowWrite {
  ref: string;
  refNorm: string;
  refCompact: string;
  data: Record<string, string>;
  contentHash: string;
  searchText: string;
}

export interface DiffInput {
  columns: readonly CatalogueColumn[];
  current: readonly CurrentRow[];
  headers: readonly string[];
  rows: readonly FileRow[];
  options: ImportOptions;
}

export interface Diff {
  counts: ImportCounts;
  /** Every ignored line and every error: the preview lists the first 20 of each. */
  ignoredLines: number[];
  errors: ImportLineError[];
  /** Lines to be written that have fewer cells than the header: they do not block, the columns they lack are empty. */
  shortLines: number[];
  newColumns: string[];
  missingColumns: string[];
  largeDelete: { count: number; percent: number } | null;
  /** The columns the catalogue has after applying, and its reference column. */
  columns: CatalogueColumn[];
  refKey: string;
  inserts: RowWrite[];
  updates: Array<RowWrite & { id: string }>;
  deleteIds: string[];
  /** Rows the catalogue holds after applying. */
  rowsAfter: number;
  /** Size of the rows' data now and after applying (`storedBytes`). */
  bytesBefore: number;
  bytesAfter: number;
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

const refLabel = (ref: string) => (ref.length > 60 ? `${ref.slice(0, 60)}…` : ref);

/**
 * File rows against the catalogue, by normalised reference. Pure: no database, no clock. A row with
 * an error of its own (reference too long, more cells than the header) or sharing its reference with
 * another is reported and left out of the counts; any error blocks applying. A row without
 * reference is ignored. Columns the file lacks keep their values unless `removeMissingColumns`, which the
 * caller applies to every row afterwards (the rows this diff rewrites already come out without them).
 */
export function diffImport(input: DiffInput): Diff {
  const { columns, current, headers, rows, options } = input;
  const targets = targetKeys(headers, columns);
  const refKey = refTarget(headers, targets, options.refColumn);
  if (refKey === undefined) throw new Error("diffImport: the reference column is not in the file");
  const refIndex = targets.indexOf(refKey);

  const existing = new Set(columns.map((column) => column.key));
  const present = new Set(targets);
  const newColumns = [...present].filter((key) => !existing.has(key));
  const missingColumns = columns.map((column) => column.key).filter((key) => !present.has(key));
  const removed = options.removeMissingColumns ? new Set(missingColumns) : new Set<string>();
  const finalColumns: CatalogueColumn[] = [
    ...columns.filter((column) => !removed.has(column.key)),
    ...newColumns.map((key) => ({ key, label: key, agentVisible: true, searchable: true })),
  ].map((column) => (column.key === refKey ? { ...column, agentVisible: true, searchable: true } : column));
  const searchable = searchKeys(finalColumns);
  const covers = coversColumns(columns, targets);

  // Classify the file rows: ignored, own error, or candidate; and group the candidates by reference.
  const ignoredLines: number[] = [];
  const errors: ImportLineError[] = [];
  const presentNorms = new Set<string>();
  const groups = new Map<string, { ref: string; lines: number[]; row: FileRow }[]>();
  const clean: Array<{ norm: string; row: FileRow }> = [];
  for (const row of rows) {
    const ref = row.cells[refIndex] ?? "";
    if (ref.trim() === "") {
      ignoredLines.push(row.line);
      continue;
    }
    const norm = normalizeRef(ref);
    presentNorms.add(norm);
    const group = groups.get(norm) ?? [];
    group.push({ ref, lines: [row.line], row });
    groups.set(norm, group);
    if (ref.length > CATALOGUE_LIMITS.maxRefChars || norm.length > CATALOGUE_LIMITS.maxRefChars) {
      errors.push({ line: row.line, code: "ref_too_long", ref: refLabel(ref) });
    } else if (row.cells.length > headers.length) {
      errors.push({ line: row.line, code: "column_count" });
    } else {
      clean.push({ norm, row });
    }
  }
  const repeated = new Set<string>();
  for (const [norm, group] of groups) {
    if (group.length < 2) continue;
    repeated.add(norm);
    const lines = group.map((entry) => entry.row.line);
    errors.push({ line: lines[0] as number, code: "duplicate_ref", ref: refLabel((group[0] as { ref: string }).ref), lines });
  }
  errors.sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));

  const byNorm = new Map(current.map((row) => [row.refNorm, row]));
  const counts: ImportCounts = { inserted: 0, updated: 0, unchanged: 0, deleted: 0, ignored: ignoredLines.length };
  const inserts: RowWrite[] = [];
  const updates: Array<RowWrite & { id: string }> = [];

  const toWrite = (ref: string, norm: string, data: Record<string, string>): RowWrite => ({
    ref,
    refNorm: norm,
    refCompact: compactRef(ref),
    data,
    contentHash: contentHash(data),
    searchText: searchTextOf(data, searchable),
  });

  const shortLines: number[] = [];
  for (const { norm, row } of clean) {
    if (repeated.has(norm)) continue;
    if (row.cells.length < headers.length) shortLines.push(row.line);
    const fileData: Record<string, string> = {};
    targets.forEach((target, index) => {
      fileData[target] = row.cells[index] ?? "";
    });
    const ref = fileData[refKey] as string;
    const stored = byNorm.get(norm);
    if (!stored) {
      counts.inserted++;
      inserts.push(toWrite(ref, norm, compactData(fileData)));
      continue;
    }
    const unchanged = covers
      ? contentHash(fileData) === stored.contentHash
      : targets.every((target) => valueOf(requireData(stored), target) === fileData[target]);
    if (unchanged) {
      // A row the file leaves as it is keeps its values; the columns being removed are taken out of
      // every row, this one included, by the caller after writing (rewriteRows).
      counts.unchanged++;
      continue;
    }
    counts.updated++;
    const base = covers ? {} : { ...requireData(stored) };
    for (const key of removed) delete base[key];
    for (const target of targets) {
      const value = fileData[target] as string;
      if (value === "") delete base[target];
      else base[target] = value;
    }
    updates.push({ id: stored.id, ...toWrite(ref, norm, base) });
  }

  const absent = current.filter((row) => !presentNorms.has(row.refNorm));
  const deleteIds = options.deleteMissingRows ? absent.map((row) => row.id) : [];
  counts.deleted = deleteIds.length;
  // Rows kept without being rewritten still lose the columns being removed (and then `data` is loaded).
  const gone = new Set([...deleteIds, ...updates.map((row) => row.id)]);
  let bytesBefore = 0;
  let bytesAfter = 0;
  for (const row of current) {
    bytesBefore += row.bytes;
    if (gone.has(row.id)) continue;
    bytesAfter +=
      removed.size === 0 ? row.bytes : storedBytes(Object.fromEntries(Object.entries(requireData(row)).filter(([key]) => !removed.has(key))));
  }
  for (const row of [...inserts, ...updates]) bytesAfter += storedBytes(row.data);

  const largeDelete =
    deleteIds.length > 0 && deleteIds.length * 100 > current.length * LARGE_DELETE_PERCENT
      ? { count: deleteIds.length, percent: Math.round((deleteIds.length * 100) / current.length) }
      : null;

  return {
    counts,
    ignoredLines,
    errors,
    shortLines,
    newColumns,
    missingColumns,
    largeDelete,
    columns: finalColumns,
    refKey,
    inserts,
    updates,
    deleteIds,
    rowsAfter: current.length + counts.inserted - counts.deleted,
    bytesBefore,
    bytesAfter,
  };
}

function requireData(row: CurrentRow): Record<string, string> {
  if (row.data === null) throw new Error("diffImport: a row without data was given although the file does not cover every column");
  return row.data;
}
