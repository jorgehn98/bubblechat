import type { CsvDelimiter, CsvEncoding } from "@/platform/csv";
import { DomainError } from "@/platform/domain";

/** What a column is for besides holding a value (CAT-D19); at most one column has each. */
export type ColumnRole = "name" | "price" | "category";

/** One column of a bot's catalogue. `key` is the CSV header it came from (trimmed). */
export interface CatalogueColumn {
  key: string;
  label: string;
  agentVisible: boolean;
  searchable: boolean;
  /**
   * Shown in the agent's search results, which list each row by its reference and these columns (the reference
   * column always is). Absent only in a catalogue from before 1.0.6 whose roles were not assigned yet.
   */
  inList?: boolean;
  role?: ColumnRole;
}

export interface Catalogue {
  botId: string;
  clientId: string;
  /** Display order; empty before the first import. The reference column is always agent-visible and searchable. */
  columns: CatalogueColumn[];
  /** Null before the first import. */
  refKey: string | null;
  rowCount: number;
  /** Rises with every write; an import prepared at another version is stale. */
  version: number;
  /** Admin switch "Usar en el agente" (default true). The tool is active when enabled and rowCount > 0. */
  agentEnabled: boolean;
  lastImportAt: Date | null;
}

export interface CatalogueRow {
  id: string;
  botId: string;
  /** The reference as written (not normalised). */
  ref: string;
  /** Values by column key, the reference included; a column without value is absent or "". */
  values: Record<string, string>;
  updatedAt: Date;
}

export type ImportFileErrorCode =
  | "too_large"
  | "too_many_columns"
  | "cell_too_long"
  | "bad_encoding"
  | "empty_file"
  /** A header cell is blank or too long, or two headers are equal after trimming (case-insensitive). */
  | "bad_header"
  | "unterminated_quote"
  /** The catalogue has rows and its reference column is not in the file. */
  | "missing_ref_column";

/** Nothing was stored. `line` is 0 for whole-file problems. */
export class ImportFileError extends DomainError {
  constructor(
    code: ImportFileErrorCode,
    readonly line: number,
  ) {
    super(code);
  }
}

/** Lines that block applying. */
export type ImportLineErrorCode = "duplicate_ref" | "ref_too_long" | "column_count";

export interface ImportOptions {
  /** A header of the file. Fixed to the catalogue's refKey once the catalogue has rows. */
  refColumn: string;
  deleteMissingRows: boolean;
  removeMissingColumns: boolean;
}

export interface ImportCounts {
  inserted: number;
  updated: number;
  unchanged: number;
  deleted: number;
  ignored: number;
}

export interface ImportLineError {
  line: number;
  code: ImportLineErrorCode;
  ref?: string;
  lines?: number[];
}

/** The lists of a prepared import that the panel pages through: what will be inserted, updated, deleted or ignored, and the lines that block. */
export type ImportListKind = "inserted" | "updated" | "deleted" | "errors" | "ignored";

export interface ImportListItem {
  /** The line of the file; null for a row of the catalogue that will be deleted. */
  line: number | null;
  /** The reference as written (cut for a long one); empty for an ignored line or a line with too many cells. */
  ref: string;
  /** The line's cells by file column, each cut; empty for a deleted row and for an error. */
  cells: string[];
  /** Set on the lines that block. A repeated reference lists its first 20 lines. */
  code?: ImportLineErrorCode;
  lines?: number[];
}

export interface ImportListPage {
  kind: ImportListKind;
  items: ImportListItem[];
  /** Where the next page starts, or null at the end. */
  next: string | null;
}

export interface ProposedRoles {
  name: string | null;
  price: string | null;
  category: string | null;
  listed: string[];
}

export interface ImportPreview {
  importId: string;
  botId: string;
  status: "prepared" | "applied";
  /** Computed when read: "changed" when the catalogue's version moved since the preview; "expired" after 1 h. Null once applied. */
  stale: "changed" | "expired" | null;
  file: { name: string; encoding: CsvEncoding; delimiter: CsvDelimiter; lines: number; columns: number };
  /** The file's header, in file order. */
  fileColumns: string[];
  options: ImportOptions;
  /** True when the catalogue already has rows: the reference column cannot change. */
  refColumnLocked: boolean;
  counts: ImportCounts;
  /** Lines of rows without reference (the first 20). */
  ignoredLines: number[];
  /** File columns the catalogue does not have / catalogue columns the file does not have. */
  newColumns: string[];
  missingColumns: string[];
  /** Rows in the catalogue now. */
  currentRows: number;
  /** Deletions above 30 % of the current rows: applying needs confirmLargeDelete. `percent` is 0–100, rounded. */
  largeDelete: { count: number; percent: number } | null;
  /** Blocking line errors (the first 20) and how many there are in total. */
  errors: ImportLineError[];
  errorCount: number;
  /** Lines with fewer cells than the header (the first 20) and how many there are. They do not block. */
  shortLines: number[];
  shortLineCount: number;
  /** The first 5 data rows of the file, raw cells by file column (each cut to 500 characters). */
  sample: { columns: string[]; rows: string[][] };
  /**
   * The roles and listed columns proposed from the headers (CAT-D19), by column key, when this import gives the
   * catalogue its roles: its first import, or one of a catalogue from before 1.0.6. Null otherwise. The columns dialog
   * changes them once the import is applied. `listed` leaves out the reference column, which is always listed.
   */
  proposedRoles: ProposedRoles | null;
  /** Applying would grow the catalogue's data past `maxDataBytes` (it is refused with `catalogue_too_large`). */
  exceedsSizeLimit: boolean;
  /** Set once applied. */
  result: { counts: ImportCounts; durationMs: number; appliedAt: Date } | null;
}

/** What a staged row will do when its import is applied. */
export const STAGED_ACTIONS = { insert: 1, update: 2 } as const;

/** Why a staged row blocks the import by itself. */
export const STAGED_ERRORS = { refTooLong: 1, columnCount: 2 } as const;
