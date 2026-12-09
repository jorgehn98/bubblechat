import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { buildZip } from "../test-kit";
import { zipLooksSafe, ZIP_LIMITS } from "./zip";

const small = (name: string) => ({ name, data: Buffer.from(`<xml>${name}</xml>`) });

describe("zipLooksSafe", () => {
  it("accepts an ordinary archive", () => {
    expect(zipLooksSafe(buildZip([small("[Content_Types].xml"), small("word/document.xml")]))).toBe(true);
  });

  it("rejects a bomb: 60 MB of zeros that deflate to about 60 KB", () => {
    const bomb = buildZip([small("[Content_Types].xml"), { name: "word/document.xml", data: Buffer.alloc(60 * 1024 * 1024) }]);
    expect(bomb.length).toBeLessThan(200_000);
    expect(zipLooksSafe(bomb)).toBe(false);
  });

  it("rejects an entry that compresses more than 100 times even when the total is small", () => {
    const entry = { name: "word/document.xml", data: Buffer.alloc(4 * 1024 * 1024) };
    expect(deflateRawSync(entry.data).length * ZIP_LIMITS.maxRatio).toBeLessThan(entry.data.length);
    expect(zipLooksSafe(buildZip([entry]))).toBe(false);
  });

  it("rejects archives whose total passes 50 MB even at a modest ratio", () => {
    const entries = [1, 2, 3].map((n) => ({ name: `part${n}.bin`, data: Buffer.from("tiny"), declared: { uncompressed: 20 * 1024 * 1024, compressed: 10 * 1024 * 1024 } }));
    expect(zipLooksSafe(buildZip(entries))).toBe(false);
  });

  it("rejects more than 2,000 entries", () => {
    const entries = Array.from({ length: ZIP_LIMITS.maxEntries + 1 }, (_unused, index) => small(`e${index}`));
    expect(zipLooksSafe(buildZip(entries))).toBe(false);
    expect(zipLooksSafe(buildZip(entries.slice(0, ZIP_LIMITS.maxEntries)))).toBe(true);
  });

  it("rejects malformed archives: no directory, a truncated one, an entry count that overruns, and a lying offset", () => {
    const good = buildZip([small("a.xml"), small("b.xml")]);
    expect(zipLooksSafe(new Uint8Array(0))).toBe(false);
    expect(zipLooksSafe(Buffer.from("PK\x03\x04 not really a zip, just text that is long enough to scan"))).toBe(false);
    expect(zipLooksSafe(good.subarray(0, good.length - 5))).toBe(false);

    const overrun = Buffer.from(good);
    overrun.writeUInt16LE(50, overrun.length - 22 + 10);
    expect(zipLooksSafe(overrun)).toBe(false);

    const lying = Buffer.from(good);
    lying.writeUInt32LE(good.length, lying.length - 22 + 16);
    expect(zipLooksSafe(lying)).toBe(false);
  });

  it("rejects zip64 markers", () => {
    const good = Buffer.from(buildZip([small("a.xml")]));
    good.writeUInt16LE(0xffff, good.length - 22 + 10);
    expect(zipLooksSafe(good)).toBe(false);
  });
});
