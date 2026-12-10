import { unescapeCell } from "./parse";
import { detectDelimiter, RecordReader } from "./reader";
import { CsvError, type CsvDelimiter, type CsvEncoding, type CsvLimits, type CsvRow } from "./types";

/**
 * Where the bytes of a CSV come from: a size known up front and a way to read them again from the start
 * (a `File`'s stream, or a buffer cut in pieces). The file is read twice, once to learn its encoding and once
 * to parse it, so that nothing but a piece of it is ever in memory.
 */
export interface CsvSource {
  size: number;
  open(): AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}

export interface OpenedCsv {
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  headers: string[];
  /** The records after the header, in file order, in pieces. A `CsvError` thrown here is the file's. */
  rows: AsyncGenerator<CsvRow[], void, void>;
}

/** The part of the first record that is looked at to find the delimiter, in characters: a header longer than this is refused later anyway. */
const HEADER_SCAN_CHARS = 262_144;

/** A source over bytes already in memory, handed out in pieces. */
export function bytesSource(bytes: Uint8Array, pieceBytes = 65_536): CsvSource {
  return {
    size: bytes.length,
    *open() {
      for (let at = 0; at < bytes.length; at += pieceBytes) yield bytes.subarray(at, at + pieceBytes);
    },
  };
}

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(a.length + b.length);
  joined.set(a);
  joined.set(b, a.length);
  return joined;
};

/** The bytes after a BOM check: a UTF-16 BOM is refused and a UTF-8 one is dropped. */
function* afterBom(bytes: Uint8Array): Generator<Uint8Array> {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) throw new CsvError("unsupported_encoding", 0);
  const rest = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  if (rest.length > 0) yield rest;
}

/** The most bytes handed on at once: a source may give the whole file as one piece (a `Blob`'s stream does), and a piece is decoded and parsed whole. */
const PIECE_BYTES = 65_536;

/** The bytes of the file without its UTF-8 BOM, in pieces of at most `PIECE_BYTES`, checking the size as they arrive; a UTF-16 BOM is refused. */
async function* body(source: CsvSource, maxBytes: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  let head: Uint8Array = new Uint8Array(0);
  let decided = false;
  const pieces = async function* () {
    for await (const chunk of source.open()) {
      total += chunk.length;
      if (total > maxBytes) throw new CsvError("too_large", 0);
      for (let at = 0; at < chunk.length; at += PIECE_BYTES) yield chunk.subarray(at, at + PIECE_BYTES);
    }
  };
  for await (const piece of pieces()) {
    if (decided) {
      yield piece;
      continue;
    }
    head = concat(head, piece);
    if (head.length < 3) continue;
    decided = true;
    yield* afterBom(head);
  }
  if (!decided && head.length > 0) yield* afterBom(head);
}

/** Whether the strict decoder refuses: the only thing that means "not UTF-8" (a source that fails to be read is that failure, not an encoding). */
function refused(decode: () => unknown): boolean {
  try {
    decode();
    return false;
  } catch {
    return true;
  }
}

/** UTF-8 when every byte of the file is valid UTF-8, else Windows-1252: the whole file or nothing. */
async function sniffEncoding(source: CsvSource, maxBytes: number): Promise<CsvEncoding> {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for await (const chunk of body(source, maxBytes)) {
    if (refused(() => decoder.decode(chunk, { stream: true }))) return "windows-1252";
  }
  return refused(() => decoder.decode()) ? "windows-1252" : "utf-8";
}

async function* decoded(source: CsvSource, encoding: CsvEncoding, maxBytes: number): AsyncGenerator<string> {
  const decoder = new TextDecoder(encoding, { ignoreBOM: true });
  for await (const chunk of body(source, maxBytes)) {
    const text = decoder.decode(chunk, { stream: true });
    if (text !== "") yield text;
  }
  const rest = decoder.decode();
  if (rest !== "") yield rest;
}

/**
 * Opens a CSV for reading in a stream: the same rules as `parseCsv` (UTF-8 with optional BOM or Windows-1252,
 * the delimiter of the first record, RFC 4180 records, the limits), with the header read at once and the other
 * records handed out as they are parsed. Throws `CsvError` for what is wrong with the whole file or the header.
 */
export async function openCsv(source: CsvSource, limits: CsvLimits, options: { unescapeFormulas?: boolean } = {}): Promise<OpenedCsv> {
  if (source.size > limits.maxBytes) throw new CsvError("too_large", 0);
  const encoding = await sniffEncoding(source, limits.maxBytes);
  const texts = decoded(source, encoding, limits.maxBytes);
  const clean = (cells: string[]) => (options.unescapeFormulas ? cells.map(unescapeCell) : cells);

  let head = "";
  let ended = false;
  while (!ended) {
    const next = await texts.next();
    ended = next.done === true;
    if (next.done) break;
    head += next.value;
    if (detectDelimiter(head).complete || head.length >= HEADER_SCAN_CHARS) break;
  }
  const { delimiter } = detectDelimiter(head);
  const reader = new RecordReader(delimiter, limits);

  async function* pieces(): AsyncGenerator<CsvRow[]> {
    try {
      const first = reader.push(head);
      head = "";
      if (first.length > 0) yield first;
      for (let next = ended ? undefined : await texts.next(); next !== undefined && !next.done; next = await texts.next()) {
        const records = reader.push(next.value);
        if (records.length > 0) yield records;
      }
      const last = reader.finish();
      if (last.length > 0) yield last;
    } finally {
      await texts.return(undefined);
    }
  }

  const source$ = pieces();
  const firstPiece = await source$.next();
  if (firstPiece.done) throw new CsvError("empty", 0);
  const headerRecord = firstPiece.value[0]!;
  const remaining = firstPiece.value.slice(1);

  async function* rows(): AsyncGenerator<CsvRow[], void, void> {
    let count = 0;
    const checked = (batch: CsvRow[]): CsvRow[] => {
      if (limits.maxRows !== undefined && count + batch.length > limits.maxRows) {
        throw new CsvError("too_many_rows", batch[limits.maxRows - count]!.line);
      }
      count += batch.length;
      return batch.map((row) => ({ line: row.line, cells: clean(row.cells) }));
    };
    try {
      if (remaining.length > 0) yield checked(remaining);
      for (;;) {
        const next = await source$.next();
        if (next.done) return;
        yield checked(next.value);
      }
    } finally {
      await source$.return(undefined);
    }
  }

  return { encoding, delimiter, headers: clean(headerRecord.cells), rows: rows() };
}
