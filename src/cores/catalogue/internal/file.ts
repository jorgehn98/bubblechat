import { z } from "zod";

import { CsvError, openCsv, type CsvDelimiter, type CsvEncoding, type CsvRow, type CsvSource } from "@/platform/csv";
import { InvalidInputError, parseInput } from "@/platform/domain";

import { refTarget, targetKeys } from "./diff";
import { CATALOGUE_LIMITS } from "./limits";
import { cleanText, foldText } from "./normalize";
import { ImportFileError, type CatalogueColumn, type ImportOptions } from "./types";

/** A file being read: its header is checked and its records come as the file is parsed. */
export interface OpenedFile {
  name: string;
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  /** Trimmed, never blank, unique ignoring case. */
  headers: string[];
  /** The records after the header, in pieces. Reading them can throw ImportFileError. */
  rows: AsyncGenerator<CsvRow[], void, void>;
}

const CSV_CODES = {
  too_large: "too_large",
  too_many_columns: "too_many_columns",
  cell_too_long: "cell_too_long",
  unterminated_quote: "unterminated_quote",
  empty: "empty_file",
  unsupported_encoding: "bad_encoding",
} as const;

/** What the core accepts as a file: bytes in memory, or a source it reads twice in pieces (the route's upload). */
export const importFileSchema = z
  .strictObject({
    name: z.string().max(1000),
    bytes: z.instanceof(Uint8Array).optional(),
    source: z.custom<CsvSource>((value) => typeof value === "object" && value !== null && typeof (value as CsvSource).open === "function" && Number.isSafeInteger((value as CsvSource).size) && (value as CsvSource).size >= 0).optional(),
  })
  .refine((file) => (file.bytes === undefined) !== (file.source === undefined), "bytes or source");

/** A file name worth keeping: no path, no control characters, at most 200 characters. */
function fileName(name: string): string {
  const base = cleanText(name).split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "catalogue.csv";
}

function fileError(error: unknown): unknown {
  if (error instanceof CsvError && error.code !== "too_many_rows") return new ImportFileError(CSV_CODES[error.code], error.line);
  return error;
}

/**
 * Opens an uploaded CSV with `platform/csv` (UTF-8 or Windows-1252, delimiter detected, formula escapes
 * undone) and checks the header: every cell filled, at most 120 characters, unique ignoring case. Throws
 * ImportFileError; nothing is stored here. The records are not read yet: they come from `rows`.
 */
export async function openFile(name: string, source: CsvSource): Promise<OpenedFile> {
  let opened;
  try {
    // No row limit is passed, so `too_many_rows` cannot happen.
    opened = await openCsv(
      source,
      { maxBytes: CATALOGUE_LIMITS.maxBytes, maxColumns: CATALOGUE_LIMITS.maxColumns, maxCellChars: CATALOGUE_LIMITS.maxCellChars },
      { unescapeFormulas: true },
    );
  } catch (error) {
    throw fileError(error);
  }
  const headers = opened.headers.map((header) => cleanText(header).trim());
  const seen = new Set<string>();
  for (const header of headers) {
    const key = header.toLowerCase();
    // "__proto__" would not survive being a key of a plain object.
    if (header === "" || header.length > CATALOGUE_LIMITS.maxLabelChars || key === "__proto__" || seen.has(key)) {
      await opened.rows.return(undefined);
      throw new ImportFileError("bad_header", 1);
    }
    seen.add(key);
  }
  const rows = opened.rows;
  async function* checked(): AsyncGenerator<CsvRow[], void, void> {
    try {
      yield* rows;
    } catch (error) {
      throw fileError(error);
    }
  }
  return { name: fileName(name), encoding: opened.encoding, delimiter: opened.delimiter, headers, rows: checked() };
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
