import { describe, expect, it } from "vitest";

import { CsvError, parseCsv, type CsvLimits, type CsvRow } from "./parse";
import { bytesSource, openCsv } from "./stream";

const limits: CsvLimits = { maxBytes: 1_000_000, maxColumns: 6, maxCellChars: 12 };
const utf8 = (text: string) => new TextEncoder().encode(text);

async function readAll(bytes: Uint8Array, pieceBytes: number, options: { unescapeFormulas?: boolean } = {}, overrides: Partial<CsvLimits> = {}) {
  const opened = await openCsv(bytesSource(bytes, pieceBytes), { ...limits, ...overrides }, options);
  const rows: CsvRow[] = [];
  for await (const batch of opened.rows) rows.push(...batch);
  return { encoding: opened.encoding, delimiter: opened.delimiter, headers: opened.headers, rows };
}

const attempt = async <T>(run: () => Promise<T> | T): Promise<T | { error: string }> => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CsvError) return { error: `${error.code}@${error.line}` };
    throw error;
  }
};

describe("openCsv", () => {
  it("reads what parseCsv reads, whatever the size of the pieces: split quotes, CRLF and multi-byte characters included", async () => {
    // A small alphabet that makes every rule meet every other one, from a fixed seed.
    const alphabet = ["a", "b", "1", ",", ";", "\t", '"', '"', "\n", "\r", "\r\n", " ", "é", "€", "'=", "x".repeat(8)];
    let seed = 20_261_210;
    const random = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    const mismatches: string[] = [];
    for (let round = 0; round < 400; round++) {
      const text = Array.from({ length: 1 + random(60) }, () => alphabet[random(alphabet.length)]).join("");
      const bytes = utf8(text);
      const expected = await attempt(() => {
        const parsed = parseCsv(bytes, limits, { unescapeFormulas: true });
        return { encoding: parsed.encoding, delimiter: parsed.delimiter, headers: parsed.headers, rows: parsed.rows };
      });
      for (const piece of [1, 2, 3, 7, 64]) {
        const read = await attempt(() => readAll(bytes, piece, { unescapeFormulas: true }));
        if (JSON.stringify(read) !== JSON.stringify(expected)) mismatches.push(`${JSON.stringify({ text, piece })}: ${JSON.stringify(read)} is not ${JSON.stringify(expected)}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("passes on a failure of the source instead of taking it for a file that is not UTF-8", async () => {
    const source = {
      size: 100,
      async *open() {
        yield utf8("ref,name\n");
        throw new Error("the disk went away");
      },
    };
    await expect(openCsv(source, limits)).rejects.toThrow("the disk went away");
  });

  it("falls back to Windows-1252 for the whole file when a byte far from the start is not UTF-8", async () => {
    const bytes = new Uint8Array([...utf8("name;price\ncaf\u00e9;1\n"), ...utf8("x;2\ncaf"), 0xe9, 0x3b, 0x80]);
    const read = await readAll(bytes, 4);
    expect(read.encoding).toBe("windows-1252");
    expect(read.rows.at(-1)?.cells).toEqual(["café", "€"]);
    // The earlier UTF-8 "é" is read as Windows-1252 too, as it is by parseCsv.
    expect(read.rows[0]?.cells[0]).toBe("cafÃ©");
  });

  it("strips a UTF-8 BOM split across pieces, and refuses a UTF-16 one", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("año,b\n1,2")]);
    for (const piece of [1, 2, 3]) expect((await readAll(bytes, piece)).headers).toEqual(["año", "b"]);
    await expect(readAll(new Uint8Array([0xff, 0xfe, 0x61, 0x00]), 1)).rejects.toMatchObject({ code: "unsupported_encoding" });
  });

  it("hands out the rows in pieces and fails in the stream, at the line of the record, with the rows before it already read", async () => {
    const opened = await openCsv(bytesSource(utf8("a,b\n1,2\n3,4\n5,6,7,8,9,10,11\n"), 4), limits);
    const seen: number[] = [];
    await expect(
      (async () => {
        for await (const batch of opened.rows) seen.push(...batch.map((row) => row.line));
      })(),
    ).rejects.toMatchObject({ code: "too_many_columns", line: 4 });
    expect(seen).toEqual([2, 3]);
  });

  it("refuses an empty file, an oversized one by its size or by the bytes it really has, and a row limit", async () => {
    await expect(readAll(utf8("\r\n\n"), 2)).rejects.toMatchObject({ code: "empty" });
    await expect(readAll(utf8("a\n1"), 2, {}, { maxBytes: 2 })).rejects.toMatchObject({ code: "too_large" });
    const lying = { size: 2, open: () => bytesSource(utf8("a\n1\n2\n3\n"), 2).open() };
    await expect(openCsv(lying, { ...limits, maxBytes: 4 })).rejects.toMatchObject({ code: "too_large" });
    const opened = await openCsv(bytesSource(utf8("a\n1\n2\n3"), 3), { ...limits, maxRows: 2 });
    await expect(
      (async () => {
        for await (const batch of opened.rows) void batch;
      })(),
    ).rejects.toMatchObject({ code: "too_many_rows", line: 4 });
  });

  it("does not keep a quoted cell that is far over the limit, and still reports a quote that never closes", async () => {
    const huge = `a,b\n1,"${"x".repeat(200_000)}`;
    await expect(readAll(utf8(huge), 1024)).rejects.toMatchObject({ code: "unterminated_quote", line: 2 });
    await expect(readAll(utf8(`${huge}"\n`), 1024)).rejects.toMatchObject({ code: "cell_too_long", line: 2 });
  });
});
