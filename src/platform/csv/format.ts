import type { CsvDelimiter } from "./parse";

// A cell that starts with these (or their full-width forms), after any
// apostrophes, runs as a formula in a spreadsheet (CSV injection). Apostrophe-led cells are escaped too, so that
// parseCsv's `unescapeFormulas` (remove one `'`) restores every value exactly.
const FORMULA_START = /^'*[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;

// A plain number such as -5, +3.5, -0,75 or 1e-3 is data, not a formula.
const NUMBER = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;

// Every candidate delimiter is quoted, not only the one in use: parseCsv
// detects the delimiter on the header line, and an unquoted `,` in a `;` file
// would otherwise win the count.
const NEEDS_QUOTES = /[",;\t\r\n]/;

// A formula inside a value, right after a separator or a line break, quotes and spaces aside. Quotes in the middle of a
// field protect nothing: a spreadsheet that expects the other separator starts a cell there. A plain number is left alone
// only up to a `;`, a line break or the end: a comma may be its decimal one, with the formula going on after it (`-1,5+A1`).
const INNER_FORMULA = /([,;\t\r\n])(?=[" ]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])(?! *[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?(?:[;\r\n]|$))/g;

export interface CsvOptions {
  delimiter: CsvDelimiter;
  /**
   * Also marks the formulas inside a value with a `'`, for a file with text of strangers. Not for a file that is imported
   * again: parseCsv's `unescapeFormulas` does not remove those.
   */
  neutralizeInner?: boolean;
}

function formatCell(value: string, neutralizeInner: boolean): string {
  const start = FORMULA_START.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  const safe = neutralizeInner ? start.replace(INNER_FORMULA, (separator) => `${separator}'`) : start;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function formatRecord(cells: string[], { delimiter, neutralizeInner = false }: CsvOptions): string {
  const record = cells.map((cell) => formatCell(cell, neutralizeInner)).join(delimiter);
  // A lone empty cell would be a blank line, which parseCsv skips.
  return record === "" ? '""' : record;
}

/** The BOM that makes Excel read the file as UTF-8. */
export const CSV_BOM = "\uFEFF";

/**
 * The records of a CSV, one per row, each ended by CRLF, with no BOM: for writing a large file in
 * pieces (`CSV_BOM`, then the header, then the rows in batches).
 */
export function toCsvRecords(rows: string[][], options: CsvOptions): string {
  return rows.map((cells) => `${formatRecord(cells, options)}\r\n`).join("");
}

/**
 * Writes a CSV for spreadsheets: UTF-8 with BOM (so Excel detects the
 * encoding), CRLF line endings and formula-injection neutralised.
 */
export function toCsv(headers: string[], rows: string[][], options: CsvOptions): string {
  return CSV_BOM + toCsvRecords([headers, ...rows], options);
}