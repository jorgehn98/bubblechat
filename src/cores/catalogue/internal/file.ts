import { z } from "zod";

import { CsvError, parseCsv, type CsvDelimiter, type CsvEncoding } from "@/platform/csv";
import { InvalidInputError, parseInput } from "@/platform/domain";

import { refTarget, targetKeys, type FileRow } from "./diff";
import { CATALOGUE_LIMITS } from "./limits";
import { cleanText, foldText } from "./normalize";
import { ImportFileError, type CatalogueColumn, type ImportOptions } from "./types";

export interface ParsedFile {
  name: string;
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  /** Trimmed, never blank, unique ignoring case. */
  headers: string[];
  rows: FileRow[];
}

const CSV_CODES = {
  too_large: "too_large",
  too_many_columns: "too_many_columns",
  cell_too_long: "cell_too_long",
  unterminated_quote: "unterminated_quote",
  empty: "empty_file",
  unsupported_encoding: "bad_encoding",
} as const;

/** A file name worth keeping: no path, no control characters, at most 200 characters. */
function fileName(name: string): string {
  const base = cleanText(name).split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "catalogue.csv";
}

/**
 * Reads an uploaded CSV with `platform/csv` (UTF-8 or Windows-1252, delimiter detected, formula
 * escapes undone) and checks the header: every cell filled, at most 120 characters, unique ignoring
 * case. Throws ImportFileError; nothing is stored here.
 */
export function parseFile(file: { name: string; bytes: Uint8Array }): ParsedFile {
  let parsed;
  try {
    parsed = parseCsv(
      file.bytes,
      {
        maxBytes: CATALOGUE_LIMITS.maxBytes,
        maxColumns: CATALOGUE_LIMITS.maxColumns,
        maxCellChars: CATALOGUE_LIMITS.maxCellChars,
      },
      { unescapeFormulas: true },
    );
  } catch (error) {
    // No row limit is passed, so `too_many_rows` cannot happen.
    if (error instanceof CsvError && error.code !== "too_many_rows") throw new ImportFileError(CSV_CODES[error.code], error.line);
    throw error;
  }
  const headers = parsed.headers.map((header) => cleanText(header).trim());
  const seen = new Set<string>();
  for (const header of headers) {
    const key = header.toLowerCase();
    // "__proto__" would not survive being a key of a plain object.
    if (header === "" || header.length > CATALOGUE_LIMITS.maxLabelChars || key === "__proto__" || seen.has(key)) {
      throw new ImportFileError("bad_header", 1);
    }
    seen.add(key);
  }
  return {
    name: fileName(file.name),
    encoding: parsed.encoding,
    delimiter: parsed.delimiter,
    headers,
    rows: parsed.rows.map((row) => ({ line: row.line, cells: row.cells.map(cleanText) })),
  };
}

const REFERENCE_NAMES = ["ref", "referencia", "reference", "sku", "code", "codigo", "cod", "id"];

/** The header that looks like a reference (ref, referencia, sku, code, código…), else the first one. */
function guessRefColumn(headers: readonly string[]): string {
  for (const name of REFERENCE_NAMES) {
    const found = headers.find((header) => foldText(header) === name);
    if (found !== undefined) return found;
  }
  return headers[0] as string;
}

const optionsSchema = z.strictObject({
  refColumn: z.string().max(CATALOGUE_LIMITS.maxLabelChars).optional(),
  deleteMissingRows: z.boolean().optional(),
  removeMissingColumns: z.boolean().optional(),
});

export interface Resolved {
  options: ImportOptions;
  /** The catalogue has rows: the reference column cannot change. */
  locked: boolean;
}

/**
 * The options of an import: defaults filled in and the reference column checked against the file.
 * `InvalidInputError({ refColumn })` for a column that is not in the file ("invalid") or a locked one
 * changed ("locked"); ImportFileError("missing_ref_column") when the catalogue has rows and the file
 * lacks their reference column.
 */
export function resolveOptions(
  catalogue: { columns: readonly CatalogueColumn[]; refKey: string | null; rowCount: number },
  headers: readonly string[],
  given: unknown,
): Resolved {
  const partial = parseInput(optionsSchema, given ?? {});
  const targets = targetKeys(headers, catalogue.columns);
  const flags = { deleteMissingRows: partial.deleteMissingRows ?? false, removeMissingColumns: partial.removeMissingColumns ?? false };
  const { refKey } = catalogue;
  if (catalogue.rowCount > 0 && refKey !== null) {
    if (partial.refColumn !== undefined && partial.refColumn.toLowerCase() !== refKey.toLowerCase()) {
      throw new InvalidInputError({ refColumn: "locked" });
    }
    if (refTarget(headers, targets, refKey) === undefined) throw new ImportFileError("missing_ref_column", 0);
    return { options: { refColumn: refKey, ...flags }, locked: true };
  }
  const usable = refKey !== null && refTarget(headers, targets, refKey) !== undefined ? refKey : guessRefColumn(headers);
  const refColumn = partial.refColumn ?? usable;
  if (refTarget(headers, targets, refColumn) === undefined) throw new InvalidInputError({ refColumn: "invalid" });
  return { options: { refColumn, ...flags }, locked: false };
}
