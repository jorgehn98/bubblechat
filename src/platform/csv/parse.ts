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

const isBreak = (char: string | undefined) => char === "\n" || char === "\r";

// Index after the line break at `index` (CRLF counts as one break).
const afterBreak = (text: string, index: number) => (text[index] === "\r" && text[index + 1] === "\n" ? index + 2 : index + 1);

const isCandidate = (char: string): char is CsvDelimiter => char === "," || char === ";" || char === "\t";

// Counts the candidates outside quotes in the first non-blank record; the most
// frequent wins, and none or a tie falls back to the comma. Quotes follow the
// reader's rule: one opens a quoted field only at the start of a field (after
// any candidate, since the delimiter is not known yet) and is literal elsewhere.
function detectDelimiter(text: string): CsvDelimiter {
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let index = 0;
  while (isBreak(text[index])) index++;
  let quoted = false;
  let fieldStart = true;
  for (; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') index++;
      else if (char === '"') quoted = false;
    } else if (isBreak(char)) {
      break;
    } else if (isCandidate(char)) {
      counts[char]++;
      fieldStart = true;
    } else {
      quoted = char === '"' && fieldStart;
      fieldStart = false;
    }
  }
  const [first, second] = (Object.entries(counts) as [CsvDelimiter, number][]).toSorted((a, b) => b[1] - a[1]);
  return first![1] > 0 && first![1] !== second![1] ? first![0] : ",";
}

/**
 * RFC 4180 records, skipping fully blank lines. A quote opens a quoted field
 * only at the start of a field; elsewhere it is kept as a literal character, as
 * is anything after a closing quote, so no data is dropped.
 */
function* readRecords(text: string, delimiter: CsvDelimiter, limits: CsvLimits): Generator<CsvRow> {
  let index = 0;
  let line = 1;
  while (index < text.length) {
    if (isBreak(text[index])) {
      index = afterBreak(text, index);
      line++;
      continue;
    }
    const start = line;
    const cells: string[] = [];
    let cell = "";
    let fieldStart = true;
    let quoted = false;
    const endCell = () => {
      if (cell.length > limits.maxCellChars) throw new CsvError("cell_too_long", start);
      if (cells.length >= limits.maxColumns) throw new CsvError("too_many_columns", start);
      cells.push(cell);
      cell = "";
      fieldStart = true;
    };
    for (;;) {
      const char = text[index];
      if (char === undefined) {
        if (quoted) throw new CsvError("unterminated_quote", start);
        endCell();
        break;
      }
      if (quoted) {
        if (char === '"' && text[index + 1] === '"') {
          cell += '"';
          index += 2;
        } else if (char === '"') {
          quoted = false;
          index++;
        } else if (isBreak(char)) {
          const next = afterBreak(text, index);
          cell += text.slice(index, next);
          index = next;
          line++;
        } else {
          cell += char;
          index++;
        }
      } else if (char === delimiter) {
        endCell();
        index++;
      } else if (isBreak(char)) {
        endCell();
        index = afterBreak(text, index);
        line++;
        break;
      } else {
        if (char === '"' && fieldStart) quoted = true;
        else cell += char;
        fieldStart = false;
        index++;
      }
    }
    yield { line: start, cells };
  }
}

const unescapeCell = (cell: string) => (ESCAPED_FORMULA.test(cell) ? cell.slice(1) : cell);

/**
 * Reads a CSV upload: UTF-8 (BOM optional) or, failing that, Windows-1252; the
 * delimiter is detected on the header line. Throws `CsvError` for files it
 * cannot read; rows whose width differs from the header are kept as they are
 * and reported in `issues`.
 */
export function parseCsv(bytes: Uint8Array, limits: CsvLimits, options: { unescapeFormulas?: boolean } = {}): ParsedCsv {
  if (bytes.length > limits.maxBytes) throw new CsvError("too_large", 0);
  const { text, encoding } = decode(bytes);
  const delimiter = detectDelimiter(text);
  const clean = (cells: string[]) => (options.unescapeFormulas ? cells.map(unescapeCell) : cells);

  let headers: string[] | undefined;
  const rows: CsvRow[] = [];
  const issues: CsvIssue[] = [];
  for (const record of readRecords(text, delimiter, limits)) {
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