import { describe, expect, it } from "vitest";

import { classifyRow, coversColumns, planRow, refIndexOf, refTarget, setupDiff, targetKeys } from "./diff";
import { diffImport, type CurrentRow, type DiffInput } from "./diff.test-kit";
import { compactData, contentHash, normalizeRef, storedBytes } from "./normalize";
import type { CatalogueColumn } from "./types";

const column = (key: string, flags: Partial<CatalogueColumn> = {}): CatalogueColumn => ({
  key,
  label: key,
  agentVisible: true,
  searchable: true,
  ...flags,
});

const stored = (id: string, data: Record<string, string>, refKey = "sku"): CurrentRow => ({
  id,
  refNorm: normalizeRef(data[refKey] as string),
  contentHash: contentHash(data),
  bytes: storedBytes(compactData(data)),
  data: compactData(data),
});

const file = (headers: string[], ...lines: string[][]) => ({
  headers,
  rows: lines.map((cells, index) => ({ line: index + 2, cells })),
});

const options = { refColumn: "sku", deleteMissingRows: false, removeMissingColumns: false };

const run = (input: Partial<DiffInput> & Pick<DiffInput, "headers" | "rows">) =>
  diffImport({ columns: [], current: [], options, ...input });

describe("diffImport: first import", () => {
  it("inserts every row and appends the file's columns with label = key, visible and searchable", () => {
    const diff = run({ ...file(["sku", "name"], ["A1", "Mug"], ["B2", ""]) });
    expect(diff.counts).toEqual({ inserted: 2, updated: 0, unchanged: 0, deleted: 0, ignored: 0 });
    expect(diff.columns).toEqual([column("sku"), column("name")]);
    expect(diff.newColumns).toEqual(["sku", "name"]);
    expect(diff.inserts.map((row) => [row.ref, row.refNorm, row.refCompact, row.data, row.searchText])).toEqual([
      ["A1", "a1", "a1", { sku: "A1", name: "Mug" }, "a1 mug"],
      ["B2", "b2", "b2", { sku: "B2" }, "b2"],
    ]);
  });

  it("accepts a file with only a header", () => {
    const diff = run({ ...file(["sku", "name"]) });
    expect(diff.counts).toEqual({ inserted: 0, updated: 0, unchanged: 0, deleted: 0, ignored: 0 });
    expect(diff.errors).toEqual([]);
    expect(diff.rowsAfter).toBe(0);
  });

  it("chooses the reference column, which is always visible and searchable", () => {
    const diff = run({ ...file(["name", "code"], ["Mug", "A1"]), options: { ...options, refColumn: "code" } });
    expect(diff.refKey).toBe("code");
    expect(diff.inserts[0]?.ref).toBe("A1");
    expect(diff.columns.find((c) => c.key === "code")).toMatchObject({ agentVisible: true, searchable: true });
  });
});

describe("diffImport: against existing rows", () => {
  const columns = [column("sku"), column("name"), column("note", { searchable: false })];
  const rows = [stored("1", { sku: "A1", name: "Mug", note: "keep me" }), stored("2", { sku: "B2", name: "Cup" })];

  it("counts a row whose file columns equal the stored ones as unchanged, even if the file has fewer columns", () => {
    const diff = run({ columns, current: rows, ...file(["sku", "name"], ["A1", "Mug"], ["B2", "Cup"]) });
    expect(diff.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: 2 });
    expect(diff.updates).toEqual([]);
    expect(diff.missingColumns).toEqual(["note"]);
  });

  it("updates changed rows keeping the values of the columns the file lacks", () => {
    const diff = run({ columns, current: rows, ...file(["sku", "name"], ["A1", "Mug XL"]) });
    expect(diff.counts).toMatchObject({ updated: 1, unchanged: 0 });
    expect(diff.updates).toHaveLength(1);
    expect(diff.updates[0]).toMatchObject({ id: "1", data: { sku: "A1", name: "Mug XL", note: "keep me" } });
    // note is not searchable: it stays out of the text.
    expect(diff.updates[0]?.searchText).toBe("a1 mug xl");
  });

  it("clears a value the file leaves empty", () => {
    const diff = run({ columns, current: rows, ...file(["sku", "name"], ["A1", ""]) });
    expect(diff.updates[0]?.data).toEqual({ sku: "A1", note: "keep me" });
  });

  it("counts a reference that differs only in case as updated and keeps the new spelling", () => {
    const diff = run({ columns, current: rows, ...file(["sku", "name"], ["a1", "Mug"]) });
    expect(diff.counts).toMatchObject({ updated: 1, unchanged: 0, inserted: 0 });
    expect(diff.updates[0]).toMatchObject({ id: "1", ref: "a1", refNorm: "a1" });
  });

  it("matches a header that differs only in case with the existing column instead of adding another", () => {
    const diff = run({ columns, current: rows, ...file(["SKU", "Name"], ["A1", "Mug"]) });
    expect(diff.newColumns).toEqual([]);
    expect(diff.counts.unchanged).toBe(1);
    expect(targetKeys(["SKU", "Name", "Extra"], columns)).toEqual(["sku", "name", "Extra"]);
    expect(refTarget(["SKU"], ["sku"], "SKU")).toBe("sku");
  });

  it("uses only the hash when the file covers every column, and agrees with comparing the values", () => {
    const all = file(["sku", "name", "note"], ["A1", "Mug", "keep me"], ["B2", "Cup", ""]);
    expect(coversColumns(columns, ["sku", "name", "note"])).toBe(true);
    const bare = rows.map((row) => ({ ...row, data: null }));
    expect(run({ columns, current: bare, ...all }).counts).toMatchObject({ unchanged: 2, updated: 0 });
    const changed = file(["sku", "name", "note"], ["A1", "Mug", "other"], ["B2", "Cup", ""]);
    const withHash = run({ columns, current: bare, ...changed });
    expect(withHash.counts).toMatchObject({ unchanged: 1, updated: 1 });
    expect(withHash.updates[0]?.data).toEqual({ sku: "A1", name: "Mug", note: "other" });
    expect(run({ columns, current: rows, ...changed }).updates).toEqual(withHash.updates);
  });

  it("adds a new column to the end and fills it only from the file", () => {
    const diff = run({ columns, current: rows, ...file(["sku", "name", "price"], ["A1", "Mug", "4"]) });
    expect(diff.newColumns).toEqual(["price"]);
    expect(diff.columns.map((c) => c.key)).toEqual(["sku", "name", "note", "price"]);
    expect(diff.columns.at(-1)).toEqual(column("price"));
    expect(diff.counts).toMatchObject({ updated: 1 });
  });

  it("drops the missing columns from the catalogue when asked, and from the rows it rewrites", () => {
    const diff = run({
      columns,
      current: rows,
      ...file(["sku", "name"], ["A1", "Mug XL"], ["B2", "Cup"]),
      options: { ...options, removeMissingColumns: true },
    });
    expect(diff.columns.map((c) => c.key)).toEqual(["sku", "name"]);
    expect(diff.missingColumns).toEqual(["note"]);
    // Row 1 changed and comes out without the dropped column; row 2 is unchanged. The rows the file
    // leaves as they are (and the absent ones) are cleaned by the caller's rewriteRows, tested with the database.
    expect(diff.counts).toMatchObject({ unchanged: 1, updated: 1 });
    expect(diff.updates.map((u) => [u.id, u.data])).toEqual([["1", { sku: "A1", name: "Mug XL" }]]);
  });

  it("builds the searched text only from columns that are searchable and visible to the agent", () => {
    const hidden = [column("sku"), column("name"), column("cost", { agentVisible: false }), column("note", { searchable: false })];
    const diff = run({ columns: hidden, ...file(["sku", "name", "cost", "note"], ["A1", "Mug", "secret", "memo"]) });
    expect(diff.inserts[0]?.searchText).toBe("a1 mug");
    expect(diff.inserts[0]?.data).toEqual({ sku: "A1", name: "Mug", cost: "secret", note: "memo" });
  });

  it("leaves absent rows alone unless asked, and lists them as deleted when asked", () => {
    const one = file(["sku", "name"], ["A1", "Mug"]);
    expect(run({ columns, current: rows, ...one }).deleteIds).toEqual([]);
    const diff = run({ columns, current: rows, ...one, options: { ...options, deleteMissingRows: true } });
    expect(diff.deleteIds).toEqual(["2"]);
    expect(diff.counts.deleted).toBe(1);
    expect(diff.rowsAfter).toBe(1);
  });
});

const current = (n: number) => Array.from({ length: n }, (_, i) => stored(String(i), { sku: `R${i}` }));

describe("diffImport: large deletes", () => {
  const columns = [column("sku")];
  const deleting = { ...options, deleteMissingRows: true };

  it("flags deleting more than 30 % of the rows, with the rounded percentage", () => {
    const diff = run({ columns, current: current(10), ...file(["sku"], ["R0"], ["R1"], ["R2"], ["R3"], ["R4"], ["R5"]), options: deleting });
    expect(diff.largeDelete).toEqual({ count: 4, percent: 40 });
  });

  it("does not flag exactly 30 %", () => {
    const diff = run({ columns, current: current(10), ...file(["sku"], ["R0"], ["R1"], ["R2"], ["R3"], ["R4"], ["R5"], ["R6"]), options: deleting });
    expect(diff.counts.deleted).toBe(3);
    expect(diff.largeDelete).toBeNull();
  });

  it("flags deleting everything when the file only has a header", () => {
    expect(run({ columns, current: current(3), ...file(["sku"]), options: deleting }).largeDelete).toEqual({ count: 3, percent: 100 });
  });

  it("does not delete a row whose file line has an error: it is present, not absent", () => {
    const diff = run({ columns, current: current(2), ...file(["sku"], ["R0"], ["R1", "extra"]), options: deleting });
    expect(diff.deleteIds).toEqual([]);
    expect(diff.errors).toEqual([{ line: 3, code: "column_count" }]);
  });
});

describe("diffImport: lines", () => {
  it("ignores rows without a reference and lists their lines, including blank and missing cells", () => {
    const diff = run({ ...file(["sku", "name"], ["A1", "Mug"], ["", "No ref"], ["  ", "Blank"], [], ["B2"]) });
    expect(diff.ignoredLines).toEqual([3, 4, 5]);
    expect(diff.counts).toMatchObject({ inserted: 2, ignored: 3 });
  });

  it("pads a row with fewer cells with empty values", () => {
    const diff = run({ ...file(["sku", "name", "price"], ["A1", "Mug"]) });
    expect(diff.errors).toEqual([]);
    expect(diff.inserts[0]?.data).toEqual({ sku: "A1", name: "Mug" });
  });

  it("lists, without blocking, the lines with fewer cells that it would write", () => {
    const diff = run({ ...file(["sku", "name", "price"], ["A1", "Mug"], ["B2", "Cup", "4"], ["C3"], ["", "x"], ["D4"], ["d4"]) });
    // Line 5 has no reference and lines 6 and 7 repeat one: none of them is written.
    expect(diff.shortLines).toEqual([2, 4]);
    expect(diff.errors.map((error) => error.code)).toEqual(["duplicate_ref"]);
  });

  it("blocks a row with more cells than the header, naming its line", () => {
    const diff = run({ ...file(["sku", "name"], ["A1", "Mug"], ["B2", "Cup", "oops"]) });
    expect(diff.errors).toEqual([{ line: 3, code: "column_count" }]);
    expect(diff.counts).toMatchObject({ inserted: 1 });
  });

  it("blocks a reference over 200 characters", () => {
    const diff = run({ ...file(["sku"], ["x".repeat(201)], ["x".repeat(200)]) });
    expect(diff.errors).toEqual([{ line: 2, code: "ref_too_long", ref: `${"x".repeat(60)}…` }]);
    expect(diff.counts.inserted).toBe(1);
  });

  it("blocks a reference repeated after normalising, with every line, and inserts neither", () => {
    const diff = run({ ...file(["sku", "name"], ["A-1", "x"], ["B2", "y"], ["a-1 ", "z"], ["A-1", "w"]) });
    expect(diff.errors).toEqual([{ line: 2, code: "duplicate_ref", ref: "A-1", lines: [2, 4, 5] }]);
    expect(diff.counts).toMatchObject({ inserted: 1 });
  });

  it("does not treat references that differ in punctuation or accents as repeated", () => {
    const diff = run({ ...file(["sku"], ["a-1"], ["a1"], ["é"], ["e"]) });
    expect(diff.errors).toEqual([]);
    expect(diff.counts.inserted).toBe(4);
  });
});

describe("diffImport: columns", () => {
  it("throws when the reference column is not in the file (the caller checks first)", () => {
    expect(() => run({ ...file(["name"], ["Mug"]) })).toThrow("reference column is not in the file");
  });

  it("keeps the old reference column as an ordinary one when an empty catalogue changes it", () => {
    const columns = [column("sku"), column("code", { searchable: false })];
    const diff = run({ columns, ...file(["sku", "code"], ["A1", "X"]), options: { ...options, refColumn: "code" } });
    expect(diff.refKey).toBe("code");
    expect(diff.columns).toEqual([column("sku"), column("code")]);
  });
});

describe("diffImport: the size of the data", () => {
  const columns = [column("sku"), column("name"), column("note")];
  // As jsonb writes them: {"sku": "A1", "name": "Mug", "note": "keep"} is 44 bytes and {"sku": "B2"} is 13.
  const kept = [stored("1", { sku: "A1", name: "Mug", note: "keep" }), stored("2", { sku: "B2" })];

  it("counts what is kept, rewritten, inserted and deleted", () => {
    const diff = run({ columns, current: kept, ...file(["sku", "name", "note"], ["A1", "Mugs", "keep"], ["C3", "", ""]), options: { ...options, deleteMissingRows: true } });
    expect(diff).toMatchObject({ bytesBefore: 57, bytesAfter: 45 + 13 });
  });

  it("takes a removed column out of the rows the file does not bring", () => {
    const diff = run({ columns, current: kept, ...file(["sku", "name"], ["B2", ""]), options: { ...options, removeMissingColumns: true } });
    // Row A1 keeps {"sku": "A1", "name": "Mug"}: 28 bytes.
    expect(diff).toMatchObject({ bytesBefore: 57, bytesAfter: 28 + 13 });
  });
});

describe("classifyRow", () => {
  it("tells a line with no reference, an ordinary one, one with too many cells and one with a reference over 200 characters", () => {
    expect(classifyRow(["", "x"], 0, 2)).toEqual({ norm: null, err: null });
    expect(classifyRow(["  "], 0, 1)).toEqual({ norm: null, err: null });
    expect(classifyRow(["name"], 1, 2)).toEqual({ norm: null, err: null });
    expect(classifyRow([" A-1 ", "x"], 0, 2)).toEqual({ norm: "a-1", err: null });
    expect(classifyRow(["A", "x", "y"], 0, 2)).toEqual({ norm: "a", err: 2 });
    expect(classifyRow(["x".repeat(201)], 0, 1).err).toBe(1);
  });

  it("stages a long reference under a key that is short, equal for equal references and never a stored reference", () => {
    const long = classifyRow(["x".repeat(300)], 0, 1);
    expect(long.norm).toMatch(/^\ufdd0long:[0-9a-f]{64}$/);
    expect(classifyRow(["x".repeat(300)], 0, 1).norm).toBe(long.norm);
    expect(classifyRow(["x".repeat(301)], 0, 1).norm).not.toBe(long.norm);
    // Too long as written, short once its spaces collapse: it keeps its normalised reference.
    expect(classifyRow([`a${" ".repeat(250)}b`], 0, 1)).toEqual({ norm: "a b", err: 1 });
  });
});

describe("setupDiff and planRow", () => {
  const columns = [column("sku"), column("name"), column("note")];
  const importOptions = { refColumn: "sku", deleteMissingRows: false, removeMissingColumns: true };

  it("finds the reference column among the file's headers, whatever the case of the catalogue's key", () => {
    expect(refIndexOf(["name", "SKU"], columns, "SKU")).toBe(1);
    expect(refIndexOf(["name"], columns, "sku")).toBe(-1);
    expect(setupDiff(columns, ["name", "SKU"], importOptions)).toMatchObject({ refKey: "sku", refIndex: 1, covers: false, missingColumns: ["note"] });
  });

  it("plans an update of a row the file lacks a column of, and weighs the row without the column being removed", () => {
    const setup = setupDiff(columns, ["sku", "name"], importOptions);
    const match = { id: "1", contentHash: "h", bytes: storedBytes({ sku: "A1", name: "Mug", note: "keep me" }), data: { sku: "A1", name: "Mug", note: "keep me" } };
    const plan = planRow(setup, ["A1", "Mug XL"], match);
    expect(plan).toMatchObject({ action: "update", write: { data: { sku: "A1", name: "Mug XL" } }, oldBytes: storedBytes({ sku: "A1", name: "Mug" }) });
    expect(planRow(setup, ["A1", "Mug"], match)).toEqual({ action: "unchanged" });
    expect(planRow(setup, ["B2", "Cup"], undefined)).toMatchObject({ action: "insert", write: { ref: "B2", refNorm: "b2", data: { sku: "B2", name: "Cup" } } });
  });

  it("throws, as the whole-file diff did, when the reference column is not in the file", () => {
    expect(() => setupDiff(columns, ["name"], importOptions)).toThrow("reference column is not in the file");
  });
});
