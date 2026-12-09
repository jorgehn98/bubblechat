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

function formatCell(value: string): string {
  const safe = FORMULA_START.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function formatRecord(cells: string[], delimiter: CsvDelimiter): string {
  const record = cells.map(formatCell).join(delimiter);
  // A lone empty cell would be a blank line, which parseCsv skips.
  return record === "" ? '""' : record;
}

/** The BOM that makes Excel read the file as UTF-8. */
export const CSV_BOM = "\uFEFF";

/**
 * The records of a CSV, one per row, each ended by CRLF, with no BOM: for writing a large file in
 * pieces (`CSV_BOM`, then the header, then the rows in batches).
 */
export function toCsvRecords(rows: string[][], options: { delimiter: CsvDelimiter }): string {
  return rows.map((cells) => `${formatRecord(cells, options.delimiter)}\r\n`).join("");
}

/**
 * Writes a CSV for spreadsheets: UTF-8 with BOM (so Excel detects the
 * encoding), CRLF line endings and formula-injection neutralised.
 */
export function toCsv(headers: string[], rows: string[][], options: { delimiter: CsvDelimiter }): string {
  return CSV_BOM + toCsvRecords([headers, ...rows], options);
}