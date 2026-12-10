import { CsvError, type CsvDelimiter, type CsvLimits, type CsvRow } from "./types";

const isBreak = (char: string | undefined) => char === "\n" || char === "\r";

const isCandidate = (char: string): char is CsvDelimiter => char === "," || char === ";" || char === "\t";

/**
 * The delimiter of a text, from its first non-blank record: counts the candidates outside quotes, and the
 * most frequent wins; none or a tie falls back to the comma. Quotes follow the reader's rule: one opens a
 * quoted field only at the start of a field (after any candidate, since the delimiter is not known yet) and
 * is literal elsewhere. `complete` says that the record ended inside `text`, so more text cannot change the answer.
 */
export function detectDelimiter(text: string): { delimiter: CsvDelimiter; complete: boolean } {
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let index = 0;
  while (isBreak(text[index])) index++;
  let quoted = false;
  let fieldStart = true;
  let complete = false;
  for (; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') index++;
      else if (char === '"') quoted = false;
    } else if (isBreak(char)) {
      complete = true;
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
  return { delimiter: first![1] > 0 && first![1] !== second![1] ? first![0] : ",", complete };
}

/**
 * RFC 4180 records, fed in pieces of any size (a quote, a CRLF or a record may be split between two of them),
 * skipping fully blank lines. A quote opens a quoted field only at the start of a field; elsewhere it is kept
 * as a literal character, as is anything after a closing quote, so no data is dropped. Memory is one record:
 * a cell over `maxCellChars` stops growing and fails when it ends, however long the quoted text goes on.
 */
export class RecordReader {
  private line = 1;
  private start = 1;
  private inRecord = false;
  private quoted = false;
  /** A quote was read inside a quoted field: the next character says whether it was doubled or the closing one. */
  private quoteSeen = false;
  /** A CR ended a line: a LF right after it belongs to the same break. */
  private afterCR = false;
  private fieldStart = true;
  private cells: string[] = [];
  private cell = "";
  private cellLength = 0;

  constructor(
    private readonly delimiter: CsvDelimiter,
    private readonly limits: Pick<CsvLimits, "maxColumns" | "maxCellChars">,
  ) {}

  private append(text: string): void {
    if (this.cellLength <= this.limits.maxCellChars) this.cell += text;
    this.cellLength += text.length;
  }

  private endCell(): void {
    if (this.cellLength > this.limits.maxCellChars) throw new CsvError("cell_too_long", this.start);
    if (this.cells.length >= this.limits.maxColumns) throw new CsvError("too_many_columns", this.start);
    this.cells.push(this.cell);
    this.cell = "";
    this.cellLength = 0;
    this.fieldStart = true;
  }

  private endRecord(rows: CsvRow[]): void {
    this.endCell();
    rows.push({ line: this.start, cells: this.cells });
    this.cells = [];
    this.inRecord = false;
  }

  /** The records that the text completes. */
  push(text: string): CsvRow[] {
    const rows: CsvRow[] = [];
    for (let index = 0; index < text.length; index++) {
      const char = text[index]!;
      if (this.afterCR) {
        this.afterCR = false;
        if (char === "\n") {
          if (this.quoted) this.append(char);
          continue;
        }
      }
      if (this.quoteSeen) {
        this.quoteSeen = false;
        if (char === '"') {
          this.append(char);
          continue;
        }
        this.quoted = false;
      }
      if (!this.inRecord) {
        if (isBreak(char)) {
          this.line++;
          this.afterCR = char === "\r";
          continue;
        }
        this.inRecord = true;
        this.start = this.line;
        this.fieldStart = true;
      }
      if (this.quoted) {
        if (char === '"') {
          this.quoteSeen = true;
        } else {
          this.append(char);
          if (isBreak(char)) {
            this.line++;
            this.afterCR = char === "\r";
          }
        }
      } else if (char === this.delimiter) {
        this.endCell();
      } else if (isBreak(char)) {
        this.endRecord(rows);
        this.line++;
        this.afterCR = char === "\r";
      } else {
        if (char === '"' && this.fieldStart) this.quoted = true;
        else this.append(char);
        this.fieldStart = false;
      }
    }
    return rows;
  }

  /** The last record, if the text did not end with a line break. A quote that never closes fails here. */
  finish(): CsvRow[] {
    if (this.quoteSeen) {
      this.quoteSeen = false;
      this.quoted = false;
    }
    if (!this.inRecord) return [];
    if (this.quoted) throw new CsvError("unterminated_quote", this.start);
    const rows: CsvRow[] = [];
    this.endRecord(rows);
    return rows;
  }
}
