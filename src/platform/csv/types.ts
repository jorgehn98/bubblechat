export type CsvDelimiter = "," | ";" | "\t";
export type CsvEncoding = "utf-8" | "windows-1252";

export interface CsvLimits {
  maxBytes: number;
  /** No limit when absent. */
  maxRows?: number;
  maxColumns: number;
  /** Counted in UTF-16 code units (`string.length`), so an emoji counts as 2. */
  maxCellChars: number;
}

export interface CsvRow {
  /** 1-based physical line where the record starts (the header is usually line 1). */
  line: number;
  cells: string[];
}

export interface CsvIssue {
  code: "column_count";
  line: number;
}

export interface ParsedCsv {
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  headers: string[];
  rows: CsvRow[];
  issues: CsvIssue[];
}

export type CsvErrorCode =
  | "too_large"
  | "too_many_rows"
  | "too_many_columns"
  | "cell_too_long"
  | "unterminated_quote"
  | "empty"
  | "unsupported_encoding";

/**
 * A file that cannot be read. `line` is the line where the offending record
 * starts, or 0 for problems of the whole file (`too_large`, `unsupported_encoding`,
 * `empty`). The message never includes cell contents.
 */
export class CsvError extends Error {
  constructor(
    readonly code: CsvErrorCode,
    readonly line: number,
  ) {
    super(line > 0 ? `CSV ${code} at line ${line}` : `CSV ${code}`);
    this.name = "CsvError";
  }
}
