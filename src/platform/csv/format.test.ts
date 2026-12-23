import { describe, expect, it } from "vitest";

import { CSV_BOM, toCsv, toCsvRecords } from "./format";
import { parseCsv, type CsvDelimiter } from "./parse";

const limits = { maxBytes: 1_000_000, maxRows: 1_000, maxColumns: 50, maxCellChars: 10_000 };

/** The cells a spreadsheet would see if it split the text by a separator other than the file's; a quote inside a cell protects nothing. */
const splitBy = (csv: string, delimiter: string) => csv.split(/\r\n|\r|\n/).flatMap((line) => line.split(delimiter));
const writeNeutralized = (value: string) => toCsvRecords([[value]], { delimiter: ",", neutralizeInner: true });

describe("toCsvRecords", () => {
  it("writes the same records as toCsv in pieces: the BOM, then the header, then each batch", () => {
    const options = { delimiter: ";" } as const;
    const rows = [["a;b", "=1+1"], ["", "-5"], ["x", "y"]];
    const whole = toCsv(["h1", "h2"], rows, options);
    expect(CSV_BOM + toCsvRecords([["h1", "h2"]], options) + toCsvRecords(rows.slice(0, 2), options) + toCsvRecords(rows.slice(2), options)).toBe(whole);
    expect(toCsvRecords([], options)).toBe("");
  });

  it.each([
    ["semi;=1+1;end", ",", ";"],
    ["comma,=1+1,end", ";", ","],
    ["tab\t@SUM(A1)", ",", "\t"],
    ["break\n=1+1;end", ",", ";"],
    ["break\r+1+1;end", ",", ";"],
    ["wide;＝1+1", ",", ";"],
    ['quoted;"=1+1";end', ",", ";"],
    ["spaced; =1+1;end", ",", ";"],
    ["double;;-1+1", ",", ";"],
    ["decimal;-1,5+A1;end", ",", ";"],
    ["trailing;+1,*A1;end", ",", ";"],
  ] as [string, CsvDelimiter, string][])("with neutralizeInner, %j holds no formula whatever separator splits it", (value, delimiter, other) => {
    const cells = splitBy(toCsvRecords([["x", value]], { delimiter, neutralizeInner: true }), other);
    expect(cells.filter((cell) => /^[" ]*[=+\-@＝＋－＠]/.test(cell))).toEqual([]);
  });

  it("with neutralizeInner, marks the inner formula with an apostrophe and leaves numbers and plain text alone", () => {
    expect(writeNeutralized("semi;=1+1;end")).toBe(`"semi;'=1+1;end"\r\n`);
    expect(writeNeutralized("=1;=2")).toBe(`"'=1;'=2"\r\n`);
    expect(writeNeutralized("tel;+34600111222;-1,5;-5")).toBe('"tel;+34600111222;-1,5;-5"\r\n');
    expect(writeNeutralized("a;b, c-d = e")).toBe('"a;b, c-d = e"\r\n');
  });

  it("leaves inner separators alone by default, so an export that is imported again is exact", () => {
    expect(toCsvRecords([["semi;=1+1"]], { delimiter: "," })).toBe('"semi;=1+1"\r\n');
  });
});

describe("toCsv", () => {
  it("writes a UTF-8 BOM, CRLF line endings and quotes only where needed", () => {
    const csv = toCsv(["name", "notes"], [["Smith, J.", 'say "hi"'], ["multi\nline", "plain"]], { delimiter: "," });
    expect(csv).toBe('\uFEFFname,notes\r\n"Smith, J.","say ""hi"""\r\n"multi\nline",plain\r\n');
  });

  it("neutralises formulas but leaves plain numbers alone", () => {
    const cells = [
      '=HYPERLINK("http://x")',
      "@SUM(A1)",
      "+34 600",
      "-5",
      "+3.5",
      "-0,75",
      "1e-3",
      ".5",
      "-",
      "'=x",
      "'plain",
      "＝1+1",
      "＋34",
      "－5",
      "＠SUM(A1)",
    ];
    const csv = toCsv(["v"], cells.map((cell) => [cell]), { delimiter: ";" });
    expect(csv.slice(1).split("\r\n")).toEqual([
      "v",
      `"'=HYPERLINK(""http://x"")"`,
      "'@SUM(A1)",
      "'+34 600",
      "-5",
      "+3.5",
      // Quoted because `,` is a candidate delimiter, not because it is a formula.
      '"-0,75"',
      "1e-3",
      ".5",
      "'-",
      "''=x",
      "'plain",
      // Full-width forms (U+FF1D, U+FF0B, U+FF0D, U+FF20), which some spreadsheets also run.
      "'＝1+1",
      "'＋34",
      "'－5",
      "'＠SUM(A1)",
      "",
    ]);
  });

  it("writes a lone empty cell as a quoted empty string so the row is not a blank line", () => {
    expect(toCsv(["a"], [[""]], { delimiter: "," })).toBe('\uFEFFa\r\n""\r\n');
  });

  const tricky = [
    'say "hi"',
    '""',
    "a,b",
    "a;b",
    "a\tb",
    "line\nbreak",
    "crlf\r\ninside",
    "cr\ronly",
    '=HYPERLINK("http://x","click")',
    "=1+1",
    "@SUM(A1:A3)",
    "+34 600 000 000",
    "-5",
    "+3.5",
    "-0,75",
    "1e-3",
    "'=x",
    "''=x",
    "'",
    "'plain",
    "\tstarts with tab",
    "\rstarts with cr",
    "-",
    "＝1+1",
    "＋34",
    "－5",
    "＠SUM(A1)",
    "'＝x",
    "",
    "  spaced  ",
    "ñandú € 中文 🚀",
  ];

  it.each([",", ";", "\t"] as CsvDelimiter[])("round-trips every value exactly with %j", (delimiter) => {
    const headers = ["id", "=header", "a;b", "a,b"];
    // Each tricky value appears in every column position.
    const rows = tricky.map((value, index) => [String(index), value, tricky[(index + 1) % tricky.length]!, value]);
    rows.push(["", "", "", ""]);
    const csv = toCsv(headers, rows, { delimiter });

    const parsed = parseCsv(new TextEncoder().encode(csv), limits, { unescapeFormulas: true });
    expect(parsed.delimiter).toBe(delimiter);
    expect(parsed.headers).toEqual(headers);
    expect(parsed.rows.map((row) => row.cells)).toEqual(rows);
    expect(parsed.issues).toEqual([]);
  });

  it("round-trips a single-column table whatever the delimiter", () => {
    const rows = tricky.map((value) => [value]);
    for (const delimiter of [",", ";", "\t"] as CsvDelimiter[]) {
      const parsed = parseCsv(new TextEncoder().encode(toCsv(["only"], rows, { delimiter })), limits, { unescapeFormulas: true });
      expect(parsed.rows.map((row) => row.cells)).toEqual(rows);
    }
  });
});