import { detectDelimiter, RecordReader } from "./reader";
import { CsvError, type CsvEncoding, type CsvIssue, type CsvLimits, type CsvRow, type ParsedCsv } from "./types";

export { CsvError, type CsvDelimiter, type CsvEncoding, type CsvErrorCode, type CsvIssue, type CsvLimits, type CsvRow, type ParsedCsv } from "./types";

// Spreadsheets run cells that start with these characters; on export one `'`
// neutralises them (see toCsv), and this removes exactly that one apostrophe.
const ESCAPED_FORMULA = /^'+[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;

function decode(bytes: Uint8Array): { text: string; encoding: CsvEncoding } {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    throw new CsvError("unsupported_encoding", 0);
  }
  const hasUtf8Bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = hasUtf8Bom ? bytes.subarray(3) : bytes;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body), encoding: "utf-8" };
  } catch {
    // Not valid UTF-8: the usual export of Excel and older tools in Western locales.
    return { text: new TextDecoder("windows-1252").decode(body), encoding: "windows-1252" };
  }
}

export const unescapeCell = (cell: string) => (ESCAPED_FORMULA.test(cell) ? cell.slice(1) : cell);

/**
 * Reads a CSV upload: UTF-8 (BOM optional) or, failing that, Windows-1252; the
 * delimiter is detected on the header line. Throws `CsvError` for files it
 * cannot read; rows whose width differs from the header are kept as they are
 * and reported in `issues`.
 */
export function parseCsv(bytes: Uint8Array, limits: CsvLimits, options: { unescapeFormulas?: boolean } = {}): ParsedCsv {
  if (bytes.length > limits.maxBytes) throw new CsvError("too_large", 0);
  const { text, encoding } = decode(bytes);
  const { delimiter } = detectDelimiter(text);
  const clean = (cells: string[]) => (options.unescapeFormulas ? cells.map(unescapeCell) : cells);

  let headers: string[] | undefined;
  const rows: CsvRow[] = [];
  const issues: CsvIssue[] = [];
  const reader = new RecordReader(delimiter, limits);
  for (const record of [...reader.push(text), ...reader.finish()]) {
    if (!headers) {
      headers = clean(record.cells);
      continue;
    }
    if (limits.maxRows !== undefined && rows.length >= limits.maxRows) throw new CsvError("too_many_rows", record.line);
    if (record.cells.length !== headers.length) issues.push({ code: "column_count", line: record.line });
    rows.push({ line: record.line, cells: clean(record.cells) });
  }
  if (!headers) throw new CsvError("empty", 0);
  return { encoding, delimiter, headers, rows, issues };
}
