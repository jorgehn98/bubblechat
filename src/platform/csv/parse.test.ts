import { describe, expect, it } from "vitest";

import { CsvError, parseCsv, type CsvLimits } from "./parse";

const limits: CsvLimits = { maxBytes: 1_000_000, maxRows: 1_000, maxColumns: 50, maxCellChars: 10_000 };
const utf8 = (text: string) => new TextEncoder().encode(text);

function csvError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("parseCsv", () => {
  it("reads headers and rows with the line where each record starts", () => {
    const result = parseCsv(utf8("sku,name,price\r\nA1,Mug,4.50\r\nB2,Cup,3\r\n"), limits);
    expect(result).toEqual({
      encoding: "utf-8",
      delimiter: ",",
      headers: ["sku", "name", "price"],
      rows: [
        { line: 2, cells: ["A1", "Mug", "4.50"] },
        { line: 3, cells: ["B2", "Cup", "3"] },
      ],
      issues: [],
    });
  });

  it("handles quoted delimiters, doubled quotes and line breaks inside quotes (RFC 4180)", () => {
    const text = 'name,notes\n"Smith, J.","He said ""hi"""\n"multi\r\nline",x\nlast,"a\nb\rc"\nend,1';
    const { rows } = parseCsv(utf8(text), limits);
    expect(rows).toEqual([
      { line: 2, cells: ["Smith, J.", 'He said "hi"'] },
      { line: 3, cells: ["multi\r\nline", "x"] },
      { line: 5, cells: ["last", "a\nb\rc"] },
      { line: 8, cells: ["end", "1"] },
    ]);
  });

  it("accepts LF, CRLF and lone CR line breaks and skips blank lines", () => {
    const { headers, rows } = parseCsv(utf8("\na,b\r\n\r\n1,2\r3,4\n\n\n5,6\n"), limits);
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([
      { line: 4, cells: ["1", "2"] },
      { line: 5, cells: ["3", "4"] },
      { line: 8, cells: ["5", "6"] },
    ]);
  });

  it("keeps headers as read and stray quotes as literal characters", () => {
    const { headers, rows } = parseCsv(utf8(' Name ,name,\n5" screen,"a"b\n'), limits);
    expect(headers).toEqual([" Name ", "name", ""]);
    expect(rows[0]!.cells).toEqual(['5" screen', "ab"]);
  });

  it("strips a UTF-8 BOM", () => {
    const result = parseCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("año,b\n1,2")]), limits);
    expect(result.encoding).toBe("utf-8");
    expect(result.headers).toEqual(["año", "b"]);
  });

  it("falls back to Windows-1252 when the bytes are not UTF-8", () => {
    // "café;€5" in Windows-1252: 0xE9 is é and 0x80 is €.
    const bytes = new Uint8Array([...utf8("name;price\ncaf"), 0xe9, 0x3b, 0x80, 0x35]);
    const result = parseCsv(bytes, limits);
    expect(result.encoding).toBe("windows-1252");
    expect(result.rows[0]!.cells).toEqual(["café", "€5"]);
  });

  it.each([
    ["UTF-16 LE", [0xff, 0xfe, 0x61, 0x00]],
    ["UTF-16 BE", [0xfe, 0xff, 0x00, 0x61]],
  ])("rejects a %s BOM", (_, bytes) => {
    expect(csvError(() => parseCsv(new Uint8Array(bytes), limits))).toMatchObject({ code: "unsupported_encoding", line: 0 });
  });

  it.each([
    ["a semicolon", "a;b;c\n1;2,5;3", ";", ["1", "2,5", "3"]],
    ["a tab", "a\tb\n1\t2", "\t", ["1", "2"]],
    ["a comma", "a,b;c\n1,2", ",", ["1", "2"]],
    ["the comma on a tie", "a,b;c;d,e\n1,2", ",", ["1", "2"]],
    ["the comma on a tie without commas", "a;b\tc\n1;2", ",", ["1;2"]],
    ["the comma with no delimiter", "only\nx;y", ",", ["x;y"]],
    ["the delimiter outside quotes", '"a;b;c",d\n1,2', ",", ["1", "2"]],
    // A quote opens a field only at its start, as in the reader; elsewhere it is an inch mark.
    ["the delimiter after a literal quote", 'Pantalla 5";Precio;Ref\n1;2;3', ";", ["1", "2", "3"]],
    ["the delimiter after a quoted header with a line break", '"a\nb";c;d\n1;2;3', ";", ["1", "2", "3"]],
  ])("detects %s on the header line", (_, text, delimiter, cells) => {
    const result = parseCsv(utf8(text), limits);
    expect(result.delimiter).toBe(delimiter);
    expect(result.rows[0]!.cells).toEqual(cells);
  });

  it("reports rows whose width differs from the header and keeps their cells", () => {
    const { rows, issues } = parseCsv(utf8("a,b\n1\n2,3\n4,5,6"), limits);
    expect(rows.map((row) => row.cells)).toEqual([["1"], ["2", "3"], ["4", "5", "6"]]);
    expect(issues).toEqual([
      { code: "column_count", line: 2 },
      { code: "column_count", line: 4 },
    ]);
  });

  it("removes one apostrophe from escaped formulas only when asked", () => {
    const text = "h\n'=SUM(A1)\n''=x\n'@x\n'-5\n'plain\n'\n";
    const cells = (unescapeFormulas: boolean) => parseCsv(utf8(text), limits, { unescapeFormulas }).rows.map((row) => row.cells[0]);
    expect(cells(true)).toEqual(["=SUM(A1)", "'=x", "@x", "-5", "'plain", "'"]);
    expect(cells(false)).toEqual(["'=SUM(A1)", "''=x", "'@x", "'-5", "'plain", "'"]);
  });

  it.each([
    ["too_large", "a,b\n1,2", { maxBytes: 6 }, 0],
    ["empty", "", {}, 0],
    ["empty", "\r\n\n", {}, 0],
    ["too_many_rows", "a\n1\n\n2\n3", { maxRows: 2 }, 5],
    ["too_many_columns", "a,b\n1,2\n3,4,5", { maxColumns: 2 }, 3],
    ["too_many_columns", "a,b,c\n1,2,3", { maxColumns: 2 }, 1],
    ["cell_too_long", 'a,b\n1,2\n"x\ny",abcdef', { maxCellChars: 5 }, 3],
    ["unterminated_quote", 'a,b\n1,2\n3,"open\nmore', {}, 3],
  ])("fails with %s", (code, text, overrides, line) => {
    const error = csvError(() => parseCsv(utf8(text), { ...limits, ...overrides }));
    expect(error).toBeInstanceOf(CsvError);
    expect(error).toMatchObject({ code, line });
  });

  it("checks the byte limit before decoding and keeps cell contents out of error messages", () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0, 0, 0, 0]);
    expect(csvError(() => parseCsv(bytes, { ...limits, maxBytes: 4 }))).toMatchObject({ code: "too_large" });
    const error = csvError(() => parseCsv(utf8("a\nsecret-value"), { ...limits, maxCellChars: 3 }));
    expect((error as Error).message).toBe("CSV cell_too_long at line 2");
  });
});