import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { toCsv } from "@/platform/csv";
import { closeDb, getDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import {
  agentStatus,
  applyImport,
  CATALOGUE_LIMITS,
  deleteRow,
  exportCsv,
  getByRefs,
  getCatalogue,
  getImport,
  ImportFileError,
  listRows,
  previewImport,
  reviewImport,
  search,
  setAgentEnabled,
  similarRows,
  updateColumns,
  upsertRow,
  getRow,
  type ImportOptions,
} from ".";
import { storedBytes } from "./internal/normalize";
import { lockBot, lockWait } from "./internal/store";
import { catImports } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);
const agent = { systemPrompt: "You help visitors.", model: "openai/gpt-5.5", fallbackModels: [], zdr: false };

async function newBot() {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, ...agent })).id;
  return { clientId, botId, client: asClient(clientId) };
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const file = (text: string, name = "catalogue.csv") => ({ name, bytes: utf8(text) });
const csvFile = (headers: string[], rows: string[][], delimiter: "," | ";" = ",") =>
  file(toCsv(headers, rows, { delimiter }));

/** Previews and applies a file in one go; returns both. */
async function importFile(scope: Scope, botId: string, upload: { name: string; bytes: Uint8Array }, change: Partial<ImportOptions> = {}, confirmLargeDelete = false) {
  const preview = await previewImport(scope, { botId, file: upload, options: change });
  const result = await applyImport(scope, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete });
  return { preview, result };
}

async function csvOf(exported: Awaited<ReturnType<typeof exportCsv>>): Promise<string> {
  let csv = "";
  if (exported) for await (const piece of exported.chunks) csv += piece;
  return csv;
}

const keys = (prefix: string) => Array.from({ length: 40 }, (_, i) => `${prefix}${i}`);

async function allRefs(scope: Scope, botId: string, term?: string) {
  const refs: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await listRows(scope, { botId, search: term, cursor, limit: 3 });
    refs.push(...page.items.map((row) => row.ref));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return refs;
}

const errorOf = async (promise: Promise<unknown>) => ((await promise.then(() => undefined, (e: unknown) => e)) as Error | undefined);
const fieldsOf = async (promise: Promise<unknown>) => ((await errorOf(promise)) as InvalidInputError).fields;
const auditActions = async (botId: string) => (await auditFor({ type: "catalogue", id: botId }, { limit: 50 })).items.toReversed().map((entry) => entry.change);

const products = [
  ["ABC-1001", "Tornillo hexagonal M8", "0.35"],
  ["ABC-1002", "Tuerca hexagonal M8", "0.20"],
  ["XYZ 2001", "Arandela plana M8", "0.05"],
  ["Q-77", "Llave inglesa", "12"],
  ["ÁRBOL-9", "Árbol de levas", "99"],
];
const productsFile = () => csvFile(["sku", "name", "price"], products);

describe("catalogue: import", () => {
  it("imports a first file, chooses the reference column, and records counts as an event and fields as audit", async () => {
    const { botId, clientId } = await newBot();
    expect(await getCatalogue(admin, botId)).toMatchObject({ botId, clientId, columns: [], refKey: null, rowCount: 0, version: 0, agentEnabled: true });

    const preview = await previewImport(admin, { botId, file: productsFile() });
    expect(preview).toMatchObject({
      status: "prepared",
      stale: null,
      file: { name: "catalogue.csv", encoding: "utf-8", delimiter: ",", lines: 5, columns: 3 },
      fileColumns: ["sku", "name", "price"],
      options: { refColumn: "sku", deleteMissingRows: false, removeMissingColumns: false },
      refColumnLocked: false,
      counts: { inserted: 5, updated: 0, unchanged: 0, deleted: 0, ignored: 0 },
      newColumns: ["sku", "name", "price"],
      missingColumns: [],
      currentRows: 0,
      largeDelete: null,
      errors: [],
      errorCount: 0,
      result: null,
    });
    expect(preview.sample.rows).toHaveLength(5);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(0);

    const result = await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
    expect(result.counts).toEqual({ inserted: 5, updated: 0, unchanged: 0, deleted: 0, ignored: 0 });
    const catalogue = await getCatalogue(admin, botId);
    expect(catalogue).toMatchObject({ refKey: "sku", rowCount: 5, version: 1 });
    expect(catalogue?.lastImportAt).toBeInstanceOf(Date);
    // The first import proposes the roles and the listed columns from the headers (CAT-D19).
    expect(catalogue?.columns).toEqual([
      { key: "sku", label: "sku", agentVisible: true, searchable: true, inList: true },
      { key: "name", label: "name", agentVisible: true, searchable: true, inList: true, role: "name" },
      { key: "price", label: "price", agentVisible: true, searchable: true, inList: true, role: "price" },
    ]);
    expect((await allRefs(admin, botId)).toSorted()).toEqual(products.map(([sku]) => sku).toSorted());

    expect(await auditActions(botId)).toEqual([{ action: "catalogue.import_apply", fields: ["rows", "columns"] }]);
    const events = await listEvents({ code: "catalogue.import_applied", clientId, limit: 5 });
    expect(events.items).toHaveLength(1);
    expect(events.items[0]).toMatchObject({ level: "info", subjectType: "bot", subjectId: botId, data: { inserted: 5, updated: 0, unchanged: 0, deleted: 0, ignored: 0 } });
    const applied = await getImport(admin, { botId, importId: preview.importId });
    expect(applied).toMatchObject({ status: "applied", stale: null, result: { counts: result.counts } });
  });

  it("is idempotent: the same file twice gives everything unchanged and applying twice changes nothing", async () => {
    const { botId } = await newBot();
    const first = await importFile(admin, botId, productsFile());
    const version = (await getCatalogue(admin, botId))?.version;
    const second = await importFile(admin, botId, productsFile());
    expect(second.preview).toMatchObject({ refColumnLocked: true, counts: { inserted: 0, updated: 0, unchanged: 5, deleted: 0 } });
    expect(second.result.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: 5 });
    expect((await getCatalogue(admin, botId))?.version).toBe((version ?? 0) + 1);

    // Applying an applied import returns its result and writes nothing.
    const again = await applyImport(admin, { botId, importId: second.preview.importId, options: second.preview.options, confirmLargeDelete: false });
    expect(again).toEqual(second.result);
    expect((await getCatalogue(admin, botId))?.version).toBe((version ?? 0) + 1);
    expect(first.result.counts.inserted).toBe(5);
  });

  it("round-trips an export: formulas, negative numbers, delimiters, newlines and accents come back unchanged", async () => {
    const { botId } = await newBot();
    const tricky = [
      ["R-1", '=HYPERLINK("http://example.test","click")', "-5"],
      ["R-2", "a;b,c\td", "line one\nline two\r\nline three"],
      ["R-3", "'=already quoted", "+3.5"],
      ["R-4", "  padded  ", '"quoted" and é ñ ü'],
      ["R-5", "@mention", ""],
    ];
    await importFile(admin, botId, csvFile(["ref", "text", "other"], tricky));
    for (const delimiter of [",", ";", "\t"] as const) {
      const exported = await exportCsv(admin, botId, { delimiter });
      expect(exported?.filename).toMatch(/^catalogue-bot-[a-z0-9]+\.csv$/);
      const csv = await csvOf(exported);
      expect(csv).toContain("'=HYPERLINK");
      expect(csv.startsWith("\uFEFFref")).toBe(true);
      const { preview } = await importFile(admin, botId, file(csv));
      expect(preview.file.delimiter).toBe(delimiter);
      expect(preview.counts).toEqual({ inserted: 0, updated: 0, unchanged: 5, deleted: 0, ignored: 0 });
    }
    const [row] = (await listRows(admin, { botId, search: "hyperlink", limit: 5 })).items;
    expect(row?.values).toEqual({ ref: "R-1", text: '=HYPERLINK("http://example.test","click")', other: "-5" });
  });

  it("reads a Windows-1252 file with semicolons and reports what it detected", async () => {
    const { botId } = await newBot();
    const text = "Referencia;Descripción;Precio\r\nA-1;Camión rojo;3,50\r\nA-2;Niño;4\r\n";
    const preview = await previewImport(admin, { botId, file: { name: "ventas.csv", bytes: Buffer.from(text, "latin1") } });
    expect(preview.file).toMatchObject({ encoding: "windows-1252", delimiter: ";", lines: 2, columns: 3, name: "ventas.csv" });
    expect(preview.options.refColumn).toBe("Referencia");
    await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
    expect((await listRows(admin, { botId, search: "camion", limit: 5 })).items[0]?.values).toEqual({ Referencia: "A-1", Descripción: "Camión rojo", Precio: "3,50" });
  });

  it("keeps the values of a column the file lacks, and drops it from the catalogue and every row when asked", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const lacking = csvFile(["sku", "name"], [["ABC-1001", "Tornillo M8 cabeza plana"], ["Q-77", "Llave inglesa"]]);

    const kept = await importFile(admin, botId, lacking);
    expect(kept.preview).toMatchObject({ missingColumns: ["price"], newColumns: [], counts: { updated: 1, unchanged: 1, inserted: 0 } });
    expect((await getCatalogue(admin, botId))?.columns.map((c) => c.key)).toEqual(["sku", "name", "price"]);
    const [row] = (await listRows(admin, { botId, search: "plana", limit: 5 })).items;
    expect(row?.values).toEqual({ sku: "ABC-1001", name: "Tornillo M8 cabeza plana", price: "0.35" });

    const dropped = await importFile(admin, botId, lacking, { removeMissingColumns: true });
    expect(dropped.preview.counts).toMatchObject({ updated: 0, unchanged: 2 });
    expect((await getCatalogue(admin, botId))?.columns.map((c) => c.key)).toEqual(["sku", "name"]);
    expect((await listRows(admin, { botId, search: "ABC-1001", limit: 5 })).items[0]?.values).toEqual({ sku: "ABC-1001", name: "Tornillo M8 cabeza plana" });
    expect((await listRows(admin, { botId, search: "0.35", limit: 5 })).total).toBe(0);
  });

  it("takes a dropped column out of the rows the file does not bring, and out of their searched text", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name", "tag"], [["A-1", "Mug", "zebra"], ["B-2", "Cup", "zebra"], ["C-3", "Jug", "zebra"]]));
    expect((await listRows(admin, { botId, search: "zebra", limit: 5 })).total).toBe(3);
    // The file brings A-1 changed and B-2 as it is, and says nothing of C-3; "tag" is not in the file.
    const { preview } = await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "Mug XL"], ["B-2", "Cup"]]), { removeMissingColumns: true });
    expect(preview).toMatchObject({ missingColumns: ["tag"], counts: { updated: 1, unchanged: 1, deleted: 0 } });
    expect((await listRows(admin, { botId, search: "zebra", limit: 5 })).total).toBe(0);
    const values = (await listRows(admin, { botId, limit: 5 })).items.map((row) => Object.entries(row.values).toSorted());
    expect(values).toEqual([
      [["name", "Mug XL"], ["sku", "A-1"]],
      [["name", "Cup"], ["sku", "B-2"]],
      [["name", "Jug"], ["sku", "C-3"]],
    ]);
    // The hash of a cleaned row is the one a later import compares with.
    expect((await importFile(admin, botId, csvFile(["sku", "name"], [["C-3", "Jug"]]))).preview.counts).toMatchObject({ unchanged: 1 });
  });

  it("adds new columns to the end as visible and searchable, and matches a header that differs only in case", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const { preview } = await importFile(admin, botId, csvFile(["SKU", "Brand"], [["Q-77", "Acme"]]));
    expect(preview).toMatchObject({ newColumns: ["Brand"], counts: { updated: 1, unchanged: 0 } });
    const catalogue = await getCatalogue(admin, botId);
    // A column of a later import is neither listed nor given a role: what the client chose stays as it is.
    expect(catalogue?.columns.at(-1)).toEqual({ key: "Brand", label: "Brand", agentVisible: true, searchable: true, inList: false });
    expect(catalogue?.columns.filter((c) => c.key.toLowerCase() === "sku")).toHaveLength(1);
  });

  it("deletes absent rows only when asked, and asks for confirmation above 30 %", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const keep = csvFile(["sku", "name", "price"], products.slice(0, 4));
    // 1 of 5 = 20 %: no confirmation.
    const small = await importFile(admin, botId, keep, { deleteMissingRows: true });
    expect(small.preview).toMatchObject({ largeDelete: null, counts: { deleted: 1, unchanged: 4 } });
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(4);

    // 3 of 4 = 75 %.
    const big = await previewImport(admin, { botId, file: csvFile(["sku", "name", "price"], [products[0]!]), options: { deleteMissingRows: true } });
    expect(big.largeDelete).toEqual({ count: 3, percent: 75 });
    const apply = (confirmLargeDelete: boolean) => applyImport(admin, { botId, importId: big.importId, options: big.options, confirmLargeDelete });
    expect(await fieldsOf(apply(false))).toEqual({ confirmLargeDelete: "required" });
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(4);
    expect((await apply(true)).counts.deleted).toBe(3);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(1);

    // A header-only file is valid and, deleting, empties the catalogue after confirmation.
    const empty = await previewImport(admin, { botId, file: file("sku,name,price\n"), options: { deleteMissingRows: true } });
    expect(empty).toMatchObject({ counts: { inserted: 0, deleted: 1 }, largeDelete: { count: 1, percent: 100 } });
  });

  it("refuses to apply a file with blocking lines, and lists them", async () => {
    const { botId } = await newBot();
    const rows = [
      ["A-1", "one"],
      ["", "no reference"],
      ["a-1 ", "repeated after normalising"],
      ["B-2", "fine"],
      ["C-3", "more cells", "than the header"],
      ["x".repeat(201), "too long"],
    ];
    const text = ["ref,name", ...rows.map((cells) => cells.map((c) => `"${c}"`).join(","))].join("\n");
    const preview = await previewImport(admin, { botId, file: file(text) });
    expect(preview.counts).toMatchObject({ inserted: 1, ignored: 1 });
    expect(preview.ignoredLines).toEqual([3]);
    expect(preview.errorCount).toBe(3);
    expect(preview.errors).toEqual([
      { line: 2, code: "duplicate_ref", ref: "A-1", lines: [2, 4] },
      { line: 6, code: "column_count" },
      { line: 7, code: "ref_too_long", ref: `${"x".repeat(60)}…` },
    ]);
    const error = await errorOf(applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false }));
    expect(error).toEqual(new ConflictError("import_blocked"));
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(0);
  });

  it("pads a short row and counts a row with a different reference case as updated", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, file("ref,a,b\nR-1,x,y\nR-2,z,w\n"));
    const { preview } = await importFile(admin, botId, file("ref,a,b\nr-1,x\nR-2\n"));
    // r-1 differs in case (and b is now empty); R-2 lost both values.
    expect(preview.counts).toMatchObject({ updated: 2, unchanged: 0 });
    const rows = (await listRows(admin, { botId, limit: 5 })).items;
    expect(rows.map((r) => [r.ref, r.values])).toEqual([
      ["r-1", { ref: "r-1", a: "x" }],
      ["R-2", { ref: "R-2" }],
    ]);
  });

  it("locks the reference column once there are rows, but lets an empty catalogue change it", async () => {
    const { botId } = await newBot();
    const upload = csvFile(["name", "code"], [["Mug", "A1"], ["Cup", "B2"]]);
    const first = await previewImport(admin, { botId, file: upload, options: { refColumn: "code" } });
    expect(first.options.refColumn).toBe("code");
    expect(await fieldsOf(previewImport(admin, { botId, file: upload, options: { refColumn: "nope" } }))).toEqual({ refColumn: "invalid" });
    await applyImport(admin, { botId, importId: first.importId, options: first.options, confirmLargeDelete: false });
    expect((await getCatalogue(admin, botId))?.refKey).toBe("code");

    expect(await fieldsOf(previewImport(admin, { botId, file: upload, options: { refColumn: "name" } }))).toEqual({ refColumn: "locked" });
    const missing = await errorOf(previewImport(admin, { botId, file: csvFile(["name"], [["Mug"]]) }));
    expect(missing).toEqual(new ImportFileError("missing_ref_column", 0));
    expect(await errorOf(reviewImport(admin, { botId, importId: (await previewImport(admin, { botId, file: upload })).importId, options: { refColumn: "name", deleteMissingRows: false, removeMissingColumns: false } }))).toBeInstanceOf(InvalidInputError);

    // Empty the catalogue; now the other column may be the reference.
    const rows = (await listRows(admin, { botId, limit: 5 })).items;
    for (const row of rows) await deleteRow(admin, { botId, rowId: row.id });
    const changed = await previewImport(admin, { botId, file: upload, options: { refColumn: "name" } });
    expect(changed).toMatchObject({ refColumnLocked: false, options: { refColumn: "name" } });
    await applyImport(admin, { botId, importId: changed.importId, options: changed.options, confirmLargeDelete: false });
    expect((await getCatalogue(admin, botId))?.refKey).toBe("name");
  });

  it("throws ImportFileError for unreadable files and stores nothing", async () => {
    const { botId } = await newBot();
    const code = async (upload: { name: string; bytes: Uint8Array }) => {
      const error = await errorOf(previewImport(admin, { botId, file: upload }));
      expect(error).toBeInstanceOf(ImportFileError);
      return [(error as ImportFileError).code, (error as ImportFileError).line];
    };
    expect(await code(file(""))).toEqual(["empty_file", 0]);
    expect(await code(file("a,,c\n1,2,3\n"))).toEqual(["bad_header", 1]);
    expect(await code(file("a,A\n1,2\n"))).toEqual(["bad_header", 1]);
    expect(await code(file(`${"x".repeat(121)},b\n`))).toEqual(["bad_header", 1]);
    expect(await code({ name: "x.csv", bytes: new Uint8Array([0xff, 0xfe, 0x61, 0x00]) })).toEqual(["bad_encoding", 0]);
    expect(await code(file('a,b\n1,"open\n'))).toEqual(["unterminated_quote", 2]);
    expect(await code(file(`${Array.from({ length: 61 }, (_, i) => `c${i}`).join(",")}\n`))).toEqual(["too_many_columns", 1]);
    expect(await code(file(`a\n${"y".repeat(5001)}\n`))).toEqual(["cell_too_long", 2]);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(0);
    await expect(previewImport(admin, { botId, file: { name: "x", bytes: "text" as unknown as Uint8Array } })).rejects.toBeInstanceOf(InvalidInputError);
  });

  it("treats headers named like Object properties as ordinary columns, and refuses __proto__", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, file("constructor,toString\nA-1,x\nA-2,\n"));
    const second = await importFile(admin, botId, file("constructor,toString\nA-1,x\nA-2,\n"));
    expect(second.preview.counts).toMatchObject({ unchanged: 2, updated: 0 });
    expect((await listRows(admin, { botId, limit: 5 })).items.map((row) => Object.entries(row.values).toSorted())).toEqual([
      [["constructor", "A-1"], ["toString", "x"]],
      [["constructor", "A-2"]],
    ]);
    expect(await errorOf(previewImport(admin, { botId, file: file("__proto__,b\n1,2\n") }))).toEqual(new ImportFileError("bad_header", 1));
    expect(await fieldsOf(upsertRow(admin, { botId, values: { toString: "only" } }))).toEqual({ constructor: "required" });
  });

  it("refuses a file that would take the catalogue past 60 columns, though the file itself has fewer", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(keys("a"), [keys("v")]));
    const error = await errorOf(previewImport(admin, { botId, file: csvFile(["a0", ...keys("b")], [["v0", ...keys("w")]]) }));
    expect(error).toEqual(new ImportFileError("too_many_columns", 0));
    // Dropping the columns the file lacks makes room.
    const { preview } = await importFile(admin, botId, csvFile(["a0", ...keys("b")], [["v0", ...keys("w")]]), { removeMissingColumns: true });
    expect(preview.newColumns).toHaveLength(40);
    expect((await getCatalogue(admin, botId))?.columns).toHaveLength(41);
  });

  it("strips characters Postgres cannot store instead of failing", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, file("ref,note\nA-1,\"bad\u0000text\"\n"));
    expect((await listRows(admin, { botId, limit: 5 })).items[0]?.values).toEqual({ ref: "A-1", note: "badtext" });
  });
});

describe("catalogue: prepared imports, versions and the lock", () => {
  it("refuses a stale import and recomputes it on review", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const prepared = await previewImport(admin, { botId, file: csvFile(["sku", "name", "price"], [...products, ["NEW-1", "New", "1"]]) });
    expect(prepared.counts).toMatchObject({ inserted: 1, unchanged: 5 });

    await upsertRow(admin, { botId, values: { sku: "NEW-1", name: "Added by hand", price: "2" } });
    expect((await getImport(admin, { botId, importId: prepared.importId }))?.stale).toBe("changed");
    const apply = () => applyImport(admin, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false });
    expect(await errorOf(apply())).toEqual(new ConflictError("stale_import"));
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(6);

    const reviewed = await reviewImport(admin, { botId, importId: prepared.importId, options: prepared.options });
    expect(reviewed).toMatchObject({ stale: null, counts: { inserted: 0, updated: 1, unchanged: 5 } });
    expect((await apply()).counts).toMatchObject({ updated: 1 });
    expect((await listRows(admin, { botId, search: "NEW-1", limit: 5 })).items[0]?.values.name).toBe("New");
  });

  it("recomputes with other options on review and refuses an apply whose options differ", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const prepared = await previewImport(admin, { botId, file: csvFile(["sku", "name", "price"], [products[0]!]) });
    expect(prepared.counts.deleted).toBe(0);
    const deleting = { ...prepared.options, deleteMissingRows: true };
    expect(await errorOf(applyImport(admin, { botId, importId: prepared.importId, options: deleting, confirmLargeDelete: true }))).toEqual(new ConflictError("options_changed"));
    const reviewed = await reviewImport(admin, { botId, importId: prepared.importId, options: deleting });
    expect(reviewed).toMatchObject({ options: deleting, counts: { deleted: 4 }, largeDelete: { count: 4, percent: 80 } });
    expect((await applyImport(admin, { botId, importId: prepared.importId, options: deleting, confirmLargeDelete: true })).counts.deleted).toBe(4);
    expect(await errorOf(reviewImport(admin, { botId, importId: prepared.importId, options: deleting }))).toEqual(new ConflictError("import_applied"));
  });

  it("refuses an expired import, a replaced one and an unknown id", async () => {
    const { botId } = await newBot();
    const first = await previewImport(admin, { botId, file: productsFile() });
    const second = await previewImport(admin, { botId, file: productsFile() });
    expect(second.importId).not.toBe(first.importId);
    expect(await getImport(admin, { botId, importId: first.importId })).toBeNull();
    const apply = (importId: string) => applyImport(admin, { botId, importId, options: second.options, confirmLargeDelete: false });
    expect(await errorOf(apply(first.importId))).toEqual(new ConflictError("import_expired"));
    expect(await errorOf(apply("not-a-uuid"))).toEqual(new ConflictError("import_expired"));
    expect(await errorOf(apply(randomUUID()))).toEqual(new ConflictError("import_expired"));
    expect(await errorOf(reviewImport(admin, { botId, importId: first.importId, options: second.options }))).toEqual(new ConflictError("import_expired"));

    await getDb().update(catImports).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(catImports.botId, botId));
    expect((await getImport(admin, { botId, importId: second.importId }))?.stale).toBe("expired");
    expect(await errorOf(apply(second.importId))).toEqual(new ConflictError("import_expired"));
    expect(await errorOf(reviewImport(admin, { botId, importId: second.importId, options: second.options }))).toEqual(new ConflictError("import_expired"));
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(0);
  });

  it("serialises a row edit behind the bot's lock, and an import prepared before it is then stale", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const prepared = await previewImport(admin, { botId, file: csvFile(["sku", "name", "price"], [...products, ["LOCK-1", "x", "1"]]) });
    let edit: Promise<{ id: string }> | undefined;
    let settled = false;
    await getDb().transaction(async (tx) => {
      await lockBot(tx, botId);
      edit = upsertRow(admin, { botId, values: { sku: "LOCK-2", name: "y", price: "2" } });
      edit.then(() => (settled = true), () => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
    });
    await edit;
    expect(settled).toBe(true);
    expect(await errorOf(applyImport(admin, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false }))).toEqual(new ConflictError("stale_import"));
  });

  it("gives up on a bot's lock that stays held, with catalogue_busy, instead of holding a connection while a long import runs", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const prepared = await previewImport(admin, { botId, file: csvFile(["sku", "name", "price"], [...products, ["BUSY-1", "x", "1"]]) });
    const waited = lockWait.ms;
    lockWait.ms = 300;
    try {
      await getDb().transaction(async (tx) => {
        await lockBot(tx, botId);
        const started = performance.now();
        const refused = [
          errorOf(upsertRow(admin, { botId, values: { sku: "BUSY-2", name: "y", price: "2" } })),
          errorOf(applyImport(admin, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false })),
          errorOf(previewImport(admin, { botId, file: productsFile() })),
        ];
        expect(await Promise.all(refused)).toEqual([new ConflictError("catalogue_busy"), new ConflictError("catalogue_busy"), new ConflictError("catalogue_busy")]);
        expect(performance.now() - started).toBeLessThan(3_000);
      });
    } finally {
      lockWait.ms = waited;
    }
    // Nothing was left half-done, and the bot's commands work again once the lock is free.
    await upsertRow(admin, { botId, values: { sku: "BUSY-2", name: "y", price: "2" } });
    // The limit is for waiting only: a command that holds the lock is not cut by it.
    await getDb().transaction(async (tx) => {
      await lockBot(tx, botId);
      expect([...(await tx.execute(sql`show lock_timeout`))]).toEqual([{ lock_timeout: "0" }]);
    });
  });

  it("lets exactly one of two concurrent applies of the same import write", async () => {
    const { botId } = await newBot();
    const prepared = await previewImport(admin, { botId, file: productsFile() });
    const apply = () => applyImport(admin, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false });
    const [a, b] = await Promise.all([apply(), apply()]);
    expect(a).toEqual(b);
    expect((await getCatalogue(admin, botId))).toMatchObject({ rowCount: 5, version: 1 });
    expect((await listEvents({ code: "catalogue.import_applied", limit: 100 })).items.filter((e) => e.subjectId === botId)).toHaveLength(1);
  });
});

describe("catalogue: rows and columns", () => {
  it("creates, replaces and deletes rows, with field errors by column key", async () => {
    const { botId } = await newBot();
    expect(await errorOf(upsertRow(admin, { botId, values: { sku: "A" } }))).toEqual(new ConflictError("no_columns"));
    await importFile(admin, botId, productsFile());

    const { id } = await upsertRow(admin, { botId, values: { sku: "  New-1 ", name: "Gadget" } });
    expect((await getRow(admin, id))).toMatchObject({ botId, ref: "  New-1 ", values: { sku: "  New-1 ", name: "Gadget" } });
    await upsertRow(admin, { botId, rowId: id, values: { sku: "NEW-1", price: "5" } });
    expect((await getRow(admin, id))?.values).toEqual({ sku: "NEW-1", price: "5" });

    expect(await fieldsOf(upsertRow(admin, { botId, values: { sku: "  ", name: "x" } }))).toEqual({ sku: "required" });
    expect(await fieldsOf(upsertRow(admin, { botId, values: { sku: "x".repeat(201), name: "y".repeat(5001) } }))).toEqual({ sku: "too_long", name: "too_long" });
    expect(await fieldsOf(upsertRow(admin, { botId, values: { sku: "abc-1001" } }))).toEqual({ sku: "duplicate_ref" });
    expect(await fieldsOf(upsertRow(admin, { botId, values: { sku: "Z", bogus: "1" } }))).toEqual({ bogus: "unknown_column" });
    expect(await errorOf(upsertRow(admin, { botId, rowId: randomUUID(), values: { sku: "Z" } }))).toBeInstanceOf(NotFoundError);
    expect(await errorOf(upsertRow(admin, { botId, rowId: "nope", values: { sku: "Z" } }))).toBeInstanceOf(NotFoundError);
    // Renaming a row to its own reference in another case is fine; to another row's is not.
    await upsertRow(admin, { botId, rowId: id, values: { sku: "new-1" } });
    expect(await fieldsOf(upsertRow(admin, { botId, rowId: id, values: { sku: "Q-77" } }))).toEqual({ sku: "duplicate_ref" });

    const version = (await getCatalogue(admin, botId))?.version;
    await upsertRow(admin, { botId, rowId: id, values: { sku: "new-1" } });
    expect((await getCatalogue(admin, botId))?.version).toBe(version);

    await deleteRow(admin, { botId, rowId: id });
    expect(await getRow(admin, id)).toBeNull();
    expect(await errorOf(deleteRow(admin, { botId, rowId: id }))).toBeInstanceOf(NotFoundError);
    const other = await newBot();
    await importFile(admin, other.botId, productsFile());
    const [foreign] = (await listRows(admin, { botId: other.botId, limit: 1 })).items;
    expect(await errorOf(deleteRow(admin, { botId, rowId: foreign!.id }))).toBeInstanceOf(NotFoundError);
    expect(await auditActions(botId)).toEqual([
      { action: "catalogue.import_apply", fields: ["rows", "columns"] },
      { action: "catalogue.row_create", fields: ["row"] },
      { action: "catalogue.row_update", fields: ["row"] },
      { action: "catalogue.row_update", fields: ["row"] },
      { action: "catalogue.row_delete", fields: ["row"] },
    ]);
  });

  it("finds a row under its new reference after renaming it, and frees the old one", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "Mug"], ["B-2", "Cup"]]));
    const [mug] = (await listRows(admin, { botId, search: "A-1", limit: 1 })).items;
    await upsertRow(admin, { botId, rowId: mug!.id, values: { sku: "A-9", name: "Mug" } });
    expect((await listRows(admin, { botId, search: "A-9", limit: 5 })).items.map((row) => row.ref)).toEqual(["A-9"]);
    expect((await listRows(admin, { botId, search: "A-1", limit: 5 })).total).toBe(0);
    expect((await search(botId, "A-9")).rows.map((row) => row.ref)).toEqual(["A-9"]);
    // A close reference may come up as a fuzzy match, but nothing is left under the old one.
    expect((await search(botId, "A-1")).rows.map((row) => row.ref)).not.toContain("A-1");
    expect(await getByRef(botId, "a-9")).toMatchObject({ found: true, row: { ref: "A-9" } });
    expect(await getByRef(botId, "A-1")).toMatchObject({ found: false });
    // The old reference is free again, and the new one is taken.
    await upsertRow(admin, { botId, values: { sku: "A-1", name: "New" } });
    expect(await fieldsOf(upsertRow(admin, { botId, values: { sku: "a-9" } }))).toEqual({ sku: "duplicate_ref" });
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(3);
  });

  it("has no row ceiling: a catalogue past the old 50,000 rows still takes a row and an import", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    await getDb().execute(sql`
      insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text)
      select ${botId}::uuid, 'F' || n, 'f' || n, 'f' || n, '{}'::jsonb, 'h', 'f' || n from generate_series(1, 49995) as n`);
    const before = (await getCatalogue(admin, botId))!.rowCount;
    await upsertRow(admin, { botId, values: { sku: "ONE-MORE" } });
    const preview = await previewImport(admin, { botId, file: csvFile(["sku"], [["ANOTHER"]]) });
    expect(preview.counts.inserted).toBe(1);
    await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(before + 2);
    expect(before + 2).toBeGreaterThan(50_000);
  });

  it("updates labels and flags, protects the reference column, and rebuilds the searched text and the rows when asked", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    const current = (await getCatalogue(admin, botId))!.columns;
    const columns = (change: (c: (typeof current)[number]) => object) => current.map((c) => ({ ...c, ...change(c) }));
    const update = (input: { columns?: typeof current; remove?: string[]; confirmRemove?: boolean }) =>
      updateColumns(admin, { botId, columns: input.columns ?? current, remove: input.remove ?? [], confirmRemove: input.confirmRemove ?? false });

    expect(await fieldsOf(update({ columns: columns((c) => (c.key === "name" ? { label: " " } : {})) }))).toEqual({ "label.name": "required" });
    expect(await fieldsOf(update({ columns: columns((c) => (c.key === "name" ? { label: "x".repeat(121) } : {})) }))).toEqual({ "label.name": "too_long" });
    expect(await fieldsOf(update({ remove: ["sku"], confirmRemove: true }))).toEqual({ remove: "ref_column" });
    expect(await fieldsOf(update({ remove: ["price"] }))).toEqual({ remove: "confirm_required" });
    expect(await errorOf(update({ columns: current.slice(1) }))).toEqual(new ConflictError("columns_changed"));
    expect(await errorOf(update({ columns: [...current, { key: "extra", label: "x", agentVisible: true, searchable: true }] }))).toEqual(new ConflictError("columns_changed"));

    const noop = (await getCatalogue(admin, botId))!.version;
    await update({});
    expect((await getCatalogue(admin, botId))?.version).toBe(noop);

    // Hide price from the agent, rename name, make price unsearchable, try to hide the reference.
    await update({
      columns: columns((c) =>
        c.key === "name" ? { label: "Nombre" } : c.key === "price" ? { agentVisible: false, searchable: false } : c.key === "sku" ? { agentVisible: false, searchable: false } : {},
      ),
    });
    const after = (await getCatalogue(admin, botId))!;
    expect(after.columns).toEqual([
      { key: "sku", label: "sku", agentVisible: true, searchable: true, inList: true },
      { key: "name", label: "Nombre", agentVisible: true, searchable: true, inList: true, role: "name" },
      { key: "price", label: "price", agentVisible: false, searchable: false, inList: true, role: "price" },
    ]);
    expect((await listRows(admin, { botId, search: "0.35", limit: 5 })).total).toBe(0);
    expect((await listRows(admin, { botId, search: "hexagonal", limit: 5 })).total).toBe(2);
    // The hidden price column keeps its role, but the agent does not see it nor filter by it (CAT-D13).
    expect(await agentStatus(botId)).toEqual({
      enabled: true,
      rowCount: 5,
      columns: [
        { key: "sku", label: "sku", inList: false },
        { key: "name", label: "Nombre", inList: true, role: "name" },
      ],
      language: "es",
    });

    await update({ columns: after.columns, remove: ["price"], confirmRemove: true });
    expect((await getCatalogue(admin, botId))?.columns.map((c) => c.key)).toEqual(["sku", "name"]);
    expect((await listRows(admin, { botId, search: "ABC-1001", limit: 1 })).items[0]?.values).toEqual({ sku: "ABC-1001", name: "Tornillo hexagonal M8" });
    expect((await auditActions(botId)).slice(-2)).toEqual([
      { action: "catalogue.columns_update", fields: ["columns"] },
      { action: "catalogue.columns_update", fields: ["columns", "removedColumns"] },
    ]);
  });

  it("lists by normalised reference with a stable cursor and a normalised search", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    // The order is the database's collation of the normalised reference: not asserted for accented ones.
    const all = await allRefs(admin, botId);
    expect(all.filter((ref) => /^[\x20-\x7e]+$/.test(ref))).toEqual(["ABC-1001", "ABC-1002", "Q-77", "XYZ 2001"]);
    expect(all).toHaveLength(5);
    expect((await listRows(admin, { botId, limit: 100 })).items.map((row) => row.ref)).toEqual(all);
    const page = await listRows(admin, { botId, limit: 2 });
    expect(page).toMatchObject({ total: 5, items: [{ ref: all[0] }, { ref: all[1] }] });
    expect(page.nextCursor).not.toBeNull();
    expect(await allRefs(admin, botId, "  ABC  ")).toEqual(["ABC-1001", "ABC-1002"]);
    expect(await allRefs(admin, botId, "arbol")).toEqual(["ÁRBOL-9"]);
    expect(await allRefs(admin, botId, "100%")).toEqual([]);
    expect(await allRefs(admin, botId, "_")).toEqual([]);
    expect(await fieldsOf(listRows(admin, { botId, search: "x".repeat(201), limit: 5 }))).toEqual({ search: "too_long" });
    for (const cursor of ["invalid-cursor", Buffer.from('["a","not-a-uuid",""]').toString("base64url")]) {
      expect(await errorOf(listRows(admin, { botId, cursor, limit: 5 }))).toBeInstanceOf(InvalidCursorError);
    }
  });

  it("only the admin switches the agent, and nothing is recorded when it does not change", async () => {
    const { botId, client } = await newBot();
    expect(await errorOf(setAgentEnabled(client, botId, false))).toBeInstanceOf(ForbiddenError);
    await setAgentEnabled(admin, botId, false);
    await setAgentEnabled(admin, botId, false);
    // Not a write of rows or columns: the version stays.
    expect((await getCatalogue(admin, botId))).toMatchObject({ agentEnabled: false, version: 0 });
    expect(await agentStatus(botId)).toEqual({ enabled: false, rowCount: 0, columns: [], language: null });
    await setAgentEnabled(admin, botId, true);
    expect(await auditActions(botId)).toEqual([
      { action: "catalogue.agent_disable", fields: ["agentEnabled"] },
      { action: "catalogue.agent_enable", fields: ["agentEnabled"] },
    ]);
    expect(await errorOf(setAgentEnabled(admin, randomUUID(), true))).toBeInstanceOf(NotFoundError);
  });
});

describe("catalogue: scope", () => {
  it("answers a client user of another client exactly as it answers a missing bot", async () => {
    const mine = await newBot();
    const theirs = await newBot();
    await importFile(admin, theirs.botId, productsFile());
    const [row] = (await listRows(admin, { botId: theirs.botId, limit: 1 })).items;
    const prepared = await previewImport(admin, { botId: theirs.botId, file: productsFile() });
    const missing = randomUUID();
    const columns = (await getCatalogue(admin, theirs.botId))!.columns;

    const asMine = async (botId: string) => ({
      catalogue: await getCatalogue(mine.client, botId),
      page: await listRows(mine.client, { botId, limit: 5 }),
      search: await listRows(mine.client, { botId, search: "abc", limit: 5 }),
      exported: await exportCsv(mine.client, botId, { delimiter: "," }),
      imported: await getImport(mine.client, { botId, importId: prepared.importId }),
      errors: await Promise.all(
        [
          upsertRow(mine.client, { botId, values: { sku: "H" } }),
          upsertRow(mine.client, { botId, rowId: row!.id, values: { sku: "H" } }),
          deleteRow(mine.client, { botId, rowId: row!.id }),
          updateColumns(mine.client, { botId, columns, remove: [], confirmRemove: false }),
          previewImport(mine.client, { botId, file: productsFile() }),
          reviewImport(mine.client, { botId, importId: prepared.importId, options: prepared.options }),
          applyImport(mine.client, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false }),
        ].map(async (promise) => (await errorOf(promise))?.constructor.name),
      ),
    });
    const foreign = await asMine(theirs.botId);
    expect(foreign).toEqual(await asMine(missing));
    expect(foreign).toMatchObject({ catalogue: null, page: { items: [], total: 0, nextCursor: null }, exported: null, imported: null });
    expect(foreign.errors).toEqual(Array(7).fill("NotFoundError"));
    expect(await getRow(mine.client, row!.id)).toBeNull();
    expect(await getRow(admin, row!.id)).not.toBeNull();
    expect((await getCatalogue(admin, theirs.botId))?.rowCount).toBe(5);
    expect(await auditActions(theirs.botId)).toHaveLength(1);
  });

  it("lets a client user work on its own catalogue, and binds cursors to the client and the bot", async () => {
    const mine = await newBot();
    const other = await newBot();
    await importFile(mine.client, mine.botId, productsFile());
    await importFile(other.client, other.botId, productsFile());
    const first = await listRows(mine.client, { botId: mine.botId, limit: 1 });
    expect(first.total).toBe(5);
    const cursor = first.nextCursor!;
    expect((await listRows(mine.client, { botId: mine.botId, cursor, limit: 1 })).items).toHaveLength(1);
    for (const replay of [
      () => listRows(other.client, { botId: other.botId, cursor, limit: 1 }),
      () => listRows(admin, { botId: mine.botId, cursor, limit: 1 }),
      () => listRows(mine.client, { botId: other.botId, cursor, limit: 1 }),
    ]) {
      expect(await errorOf(replay())).toBeInstanceOf(InvalidCursorError);
    }
    const entries = (await auditFor({ type: "catalogue", id: mine.botId }, { limit: 5 })).items;
    expect(entries[0]).toMatchObject({ actor: { type: "user", id: mine.client.userId }, subject: { clientId: mine.clientId } });
  });
});

/** A catalogue for the agent reads: a hidden column, a renamed one and a value longer than the old 500-character cut. */
async function seeded() {
  const { botId } = await newBot();
  const long = "d".repeat(5_000);
  await importFile(
    admin,
    botId,
    csvFile(["sku", "name", "description", "internal"], [
      ...products.map(([sku, name]) => [sku!, name!, "", "cost 1"]),
      ["LONG-1", "Largo", long, "cost 2"],
    ]),
  );
  const columns = (await getCatalogue(admin, botId))!.columns;
  await updateColumns(admin, {
    botId,
    columns: columns.map((c) => (c.key === "internal" ? { ...c, agentVisible: false, searchable: false } : c.key === "name" ? { ...c, label: "Nombre" } : c)),
    remove: [],
    confirmRemove: false,
  });
  return botId;
}

const refsOf = async (botId: string, query: string, limit?: number) => (await search(botId, query, { limit })).rows.map((row) => row.ref);

/** One reference through `getByRefs`, as its single item. */
async function getByRef(botId: string, reference: string, options: { abortSignal?: AbortSignal } = {}) {
  const [item] = (await getByRefs(botId, [reference], options)).items;
  return item?.found ? { found: true, row: item.row } : { found: false, suggestions: item?.suggestions ?? [] };
}

describe("catalogue: agent reads", () => {

  it("reports its status, and null for a bot that does not exist", async () => {
    const botId = await seeded();
    expect(await agentStatus(botId)).toEqual({
      enabled: true,
      rowCount: 6,
      columns: [
        { key: "sku", label: "sku", inList: false },
        { key: "name", label: "Nombre", inList: true, role: "name" },
        { key: "description", label: "description", inList: false },
      ],
      language: "es",
    });
    expect(await agentStatus(randomUUID())).toBeNull();
    expect(await agentStatus("nope")).toBeNull();
    expect(await agentStatus((await newBot()).botId)).toEqual({ enabled: true, rowCount: 0, columns: [], language: null });
  });

  it("guesses the language of the catalogue from what the agent sees, and only while the agent uses it", async () => {
    const { botId } = await newBot();
    await importFile(
      admin,
      botId,
      csvFile(["sku", "name"], [
        ["A-1", "Black bolt with the washer"],
        ["A-2", "Steel nut for the frame"],
      ]),
    );
    expect((await agentStatus(botId))?.language).toBe("en");
    await setAgentEnabled(admin, botId, false);
    expect((await agentStatus(botId))?.language).toBeNull();
  });

  it("gives a null language, and no error, when the sample of rows cannot be read, with only the code logged", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "Black bolt with the washer"], ["A-2", "Steel nut for the frame"]]));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // The sample is the only read of agentStatus that runs in a transaction: 57014 is a cancelled statement.
    const failing = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(Object.assign(new Error("select data where secret"), { code: "57014" }));
    try {
      expect(await agentStatus(botId)).toMatchObject({ enabled: true, rowCount: 2, language: null });
      expect(failing).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(String(logged.mock.calls[0]![0])).toContain("57014");
      expect(String(logged.mock.calls[0]![0])).not.toContain("secret");
    } finally {
      failing.mockRestore();
      logged.mockRestore();
    }
    // The read works again.
    expect((await agentStatus(botId))?.language).toBe("en");
  });

  it("does not read a French catalogue as Spanish, and still reads a Spanish one with accents", async () => {
    const { botId } = await newBot();
    await importFile(
      admin,
      botId,
      csvFile(["sku", "name"], [
        ["F-1", "Écrou hexagonal inoxydable"],
        ["F-2", "Vis à tête cylindrique"],
        ["F-3", "Rondelle électrolytique"],
      ]),
    );
    expect((await agentStatus(botId))?.language).toBeNull();

    const spanish = (await newBot()).botId;
    await importFile(admin, spanish, csvFile(["sku", "name"], [["S-1", "Estantería colgante con repisas para el salón"], ["S-2", "Tuerca de acero"]]));
    expect((await agentStatus(spanish))?.language).toBe("es");
  });

  it("finds by tier: exact, letters and digits, prefix, contains", async () => {
    const botId = await seeded();
    expect((await refsOf(botId, "abc-1001"))[0]).toBe("ABC-1001");
    expect((await refsOf(botId, "  ABC-1001  "))[0]).toBe("ABC-1001");
    expect((await refsOf(botId, "xyz2001"))[0]).toBe("XYZ 2001");
    expect((await refsOf(botId, "XYZ-2001"))[0]).toBe("XYZ 2001");
    expect((await refsOf(botId, "arbol 9"))[0]).toBe("ÁRBOL-9");
    expect((await refsOf(botId, "ABC-10")).slice(0, 2)).toEqual(["ABC-1001", "ABC-1002"]);
    expect((await refsOf(botId, "1002"))[0]).toBe("ABC-1002");
    // In no reference: close to two of them alike, which tie.
    expect((await refsOf(botId, "a-100")).slice(0, 2).toSorted()).toEqual(["ABC-1001", "ABC-1002"]);
  });

  it("forgives a typo of one or two characters in the words", async () => {
    const botId = await seeded();
    expect((await refsOf(botId, "tornilo hexagonal")).slice(0, 3)).toContain("ABC-1001");
    expect((await refsOf(botId, "tornillo hexagnal")).slice(0, 3)).toContain("ABC-1001");
    expect((await refsOf(botId, "tornilllo")).slice(0, 3)).toContain("ABC-1001");
    expect((await refsOf(botId, "arandla plana")).slice(0, 3)).toContain("XYZ 2001");
    expect((await refsOf(botId, "llave ingles"))[0]).toBe("Q-77");
    expect((await refsOf(botId, "plana arandela")).slice(0, 3)).toContain("XYZ 2001");
    expect((await refsOf(botId, "ARBOL de LEVAS"))[0]).toBe("ÁRBOL-9");
  });

  it("only matches a reference that equals or starts with a query under 3 characters", async () => {
    const botId = await seeded();
    expect(await refsOf(botId, "q")).toEqual(["Q-77"]);
    expect(await refsOf(botId, "ab")).toEqual(["ABC-1001", "ABC-1002"]);
    // M8 is in three names, but a 2-character query does not search them.
    expect(await search(botId, "m8")).toEqual({ total: 0, hasMore: false, rows: [] });
    expect((await refsOf(botId, "m8 ")).length).toBe(0);
    expect((await refsOf(botId, "hexagonal m8")).slice(0, 2).toSorted()).toEqual(["ABC-1001", "ABC-1002"]);
  });

  it("returns nothing for no match, an empty query or an unknown bot, and caps the result", async () => {
    const botId = await seeded();
    expect(await search(botId, "zzzzzzzz")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["zzzzzzzz"] });
    // An empty query lists the catalogue, with an exact total.
    const listing = await search(botId, "   ");
    expect(listing).toMatchObject({ total: 6, hasMore: false });
    expect(listing.rows.map((row) => row.ref)).toEqual(expect.arrayContaining(["ABC-1001", "ABC-1002", "ÁRBOL-9"]));
    expect(await search(randomUUID(), "abc")).toEqual({ total: 0, hasMore: false, rows: [] });
    expect(await search("nope", "abc")).toEqual({ total: 0, hasMore: false, rows: [] });
    const many = await search(botId, "a", { limit: 99 });
    expect(many.rows.length).toBeLessThanOrEqual(50);
    expect((await search(botId, "m8 hexagonal", { limit: 1 })).rows).toHaveLength(1);
    expect((await search(botId, "hexagonal m8", { limit: 1 })).total).toBe(2);
  });

  it("lists a row by its listed columns, and gives every visible column by label in the record, with a 5,000-character value whole", async () => {
    const botId = await seeded();
    const { rows } = await search(botId, "LONG-1");
    expect(rows[0]).toEqual({ ref: "LONG-1", values: { Nombre: "Largo" } });
    expect(await getByRef(botId, "LONG-1")).toEqual({ found: true, row: { ref: "LONG-1", values: { sku: "LONG-1", Nombre: "Largo", description: "d".repeat(5_000) } } });
    expect(JSON.stringify(await getByRefs(botId, ["LONG-1"]))).not.toContain("cost");
    // Hidden columns are not searched either: their words are ones the catalogue does not have.
    expect(await search(botId, "cost")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["cost"] });
  });

  it("gets a row by exact reference, else suggests up to 3 similar ones", async () => {
    const botId = await seeded();
    expect(await getByRef(botId, " abc-1001 ")).toEqual({ found: true, row: { ref: "ABC-1001", values: { sku: "ABC-1001", Nombre: "Tornillo hexagonal M8" } } });
    const near = await getByRef(botId, "ABC 1001");
    expect(near).toMatchObject({ found: false });
    expect((near as { suggestions: string[] }).suggestions[0]).toBe("ABC-1001");
    const typo = (await getByRef(botId, "ABC-1011")) as { suggestions: string[] };
    expect(typo.suggestions.length).toBeGreaterThan(0);
    expect(typo.suggestions.length).toBeLessThanOrEqual(3);
    expect(typo.suggestions).toContain("ABC-1001");
    expect(await getByRef(botId, "completely different")).toEqual({ found: false, suggestions: [] });
    expect(await getByRef(botId, "")).toEqual({ found: false, suggestions: [] });
    expect(await getByRef(randomUUID(), "ABC-1001")).toEqual({ found: false, suggestions: [] });
  });

  it("reads nothing once the caller's signal has fired", async () => {
    const botId = await seeded();
    expect((await search(botId, "ABC-1001")).total).toBeGreaterThan(0);
    expect(await search(botId, "ABC-1001", { abortSignal: AbortSignal.abort() })).toEqual({ total: 0, hasMore: false, rows: [] });
    expect(await getByRef(botId, "ABC-1001")).toMatchObject({ found: true });
    expect(await getByRef(botId, "ABC-1001", { abortSignal: AbortSignal.abort() })).toEqual({ found: false, suggestions: [] });
  });
});

/** Charger rows with the number and the unit written both ways: "15 W" in a column, "15W" in a description. */
async function chargers() {
  const { botId } = await newBot();
  const powers = [9, 12, 20, 24, 30];
  const decoys = powers.flatMap((watts) =>
    ["negro", "blanco", "gris"].map((colour) => [
      `CH-${watts}-${colour.slice(0, 2)}`, `Cargador ${colour}`, `${watts} W`, `${watts % 2 === 0 ? 12 : 24} V`, `Cargador portátil ${colour} ${watts} W`,
    ]),
  );
  await importFile(
    admin,
    botId,
    csvFile(["sku", "name", "power", "voltage", "description"], [
      ...decoys,
      ["CH-15-NE-12V", "Cargador negro", "15 W", "12 V", "Cargador portátil negro 15 W 12 V"],
      ["CH-15-BL-12V", "Cargador blanco", "15 W", "12 V", "Cargador portátil blanco 15 W 12 V"],
      ["CH-15-NE-24V", "Cargador negro", "15 W", "24 V", "Cargador portátil negro 15 W 24 V"],
      ["BT-30-BL-24V", "Batería plegable", "", "", "Batería para bicicleta plegable blanco 30W 24V"],
      ["BT-18-BL-24V", "Batería plegable", "", "", "Batería para bicicleta plegable blanco 18W 24V"],
      ["BT-30-BL-12V", "Batería plegable", "", "", "Batería para bicicleta plegable blanco 30W 12V"],
      ["BT-30-NE-24V", "Batería plegable", "", "", "Batería para bicicleta plegable negro 30W 24V"],
    ]),
  );
  return botId;
}

describe("catalogue: another bot's rows never answer", () => {
  it("does not return a row of another bot, whatever the spelling of a quantity in the query", async () => {
    const mine = await chargers();
    const other = await newBot();
    await importFile(
      admin,
      other.botId,
      csvFile(["sku", "name", "power", "voltage", "description"], [
        ["OTHER-15-NE-12V", "Cargador negro", "15 W", "12 V", "Cargador portátil negro 15 W 12 V"],
        ["OTHER-15-NE-12V-B", "Cargador negro", "15 W", "12 V", "Cargador portátil negro 15 W 12 V"],
      ]),
    );
    for (const query of ["cargador 15W 12V negro", "cargador 15 W 12 V negro", "15w", "OTHER-15-NE-12V", "other 15 ne 12v"]) {
      const result = await search(mine, query);
      expect(result.rows.map((row) => row.ref).filter((ref) => ref.startsWith("OTHER"))).toEqual([]);
    }
    // Its own similar row may be suggested; the other bot's never is.
    const byRef = await getByRef(mine, "OTHER-15-NE-12V");
    expect(byRef).toMatchObject({ found: false });
    expect((byRef as { suggestions: string[] }).suggestions.filter((ref) => ref.startsWith("OTHER"))).toEqual([]);
    expect((await search(other.botId, "cargador 15W 12V negro")).rows.map((row) => row.ref).toSorted()).toEqual(["OTHER-15-NE-12V", "OTHER-15-NE-12V-B"]);
  });
});

describe("catalogue: a row with every word beats a fuzzy one", () => {
  it("puts the rows that contain all the words first, whatever else is similar to the query", async () => {
    const { botId } = await newBot();
    // Near misses: each is one word away from "cargador negro 15W 12V" and shorter than the real rows, so they are closer by similarity.
    const nearMisses = [
      ...[8, 9, 10, 11, 12, 13].map((watts) => [`NM-${watts}`, "Cargador negro", `${watts} W`, "12 V", ""]),
      ["NM-BL", "Cargador blanco", "15 W", "12 V", ""],
      ["NM-24V", "Cargador negro", "15 W", "24 V", ""],
      ["NM-36", "Cargador negro", "15 W", "36 V", ""],
      ["NM-48", "Cargador negro", "15 W", "48 V", ""],
    ];
    await importFile(
      admin,
      botId,
      csvFile(["sku", "name", "power", "voltage", "description"], [
        ...nearMisses,
        ["ZZ-REAL-20", "Estación de carga", "15 W", "12 V", "Cargador de pared, acabado negro, apto para tiendas y talleres"],
        ["ZZ-REAL-25", "Estación de carga", "15 W", "12 V", "Cargador de pared, acabado negro, apto para hogares y oficinas"],
        ["ZZ-REAL-45", "Estación de carga", "15 W", "12 V", "Cargador de pared, acabado negro, apto para garajes y trasteros"],
      ]),
    );
    expect((await refsOf(botId, "cargador negro 15W 12V")).slice(0, 3).toSorted()).toEqual(["ZZ-REAL-20", "ZZ-REAL-25", "ZZ-REAL-45"]);
  });

  it("still falls back to the fuzzy tier for a typo, and keeps a single word working", async () => {
    const botId = await chargers();
    expect((await refsOf(botId, "cargadro 15W 12V negro"))[0]).toContain("CH-15");
    expect((await refsOf(botId, "plegable"))[0]).toMatch(/^BT-/);
  });
});

/** A small shop where «negra» is in 13 rows, «lámpara» in 2 and a reference is mentioned in another row's text. */
async function shop() {
  const { botId } = await newBot();
  const black = Array.from({ length: 12 }, (_, i) => [`BK-${i}`, `Taza negra ${i}`, "Cerámica negra"]);
  await importFile(
    admin,
    botId,
    csvFile(["sku", "name", "description"], [
      ["LMP-1", "Lámpara de pie", "Luz de salón, acabado negro"],
      ["LMP-2", "Lámpara de mesa", "Flexo de escritorio"],
      ["AB-1", "Regleta", "Cuatro tomas"],
      ["AB-10", "Regleta larga", "Seis tomas"],
      ["ZZ-9", "Adaptador", "Recambio compatible con AB-1"],
      ...black,
    ]),
  );
  return botId;
}

/** What the driver throws for a cancelled statement: its message carries the visitor's words. */
const cancelled = () => Object.assign(new Error("select where quokka"), { code: "57014" });

describe("catalogue: words of a query one by one", () => {
  it("leaves out the words a question is made of and keeps what it is about", async () => {
    const botId = await shop();
    expect((await refsOf(botId, "necesito una lámpara de pie para el salón"))[0]).toBe("LMP-1");
  });

  it("ranks a row with a rare word above rows with only a common one, when no row has every word", async () => {
    const botId = await shop();
    // No row holds «lámpara», «roja» and «negra» at once; «negra» is in 13 rows and «lámpara» in 2.
    const refs = await refsOf(botId, "lámpara roja negra");
    expect(refs.slice(0, 2).toSorted()).toEqual(["LMP-1", "LMP-2"]);
    // The page holds every row with one of the words: the 2 lamps and the 12 black cups.
    expect(refs.length).toBe(14);
  });

  it("forgives a typo in one word while the others match as written", async () => {
    const botId = await shop();
    expect((await refsOf(botId, "lampra de mesa"))[0]).toBe("LMP-2");
    expect((await refsOf(botId, "regletta tomas")).slice(0, 2).toSorted()).toEqual(["AB-1", "AB-10"]);
  });

  it("answers an exact reference with it and the references that start with it, not with the rows that mention it", async () => {
    const botId = await shop();
    expect(await refsOf(botId, "AB-1")).toEqual(["AB-1", "AB-10"]);
  });

  it("answers a partial reference whose letters no row's text holds with the references alone", async () => {
    const botId = await shop();
    // «mp1» is inside the reference LMP-1 but in no searched text (which holds «lmp-1»): no word tier looks for a typo of it.
    expect(await refsOf(botId, "mp1")).toEqual(["LMP-1"]);
  });

  it("names the words no row contains when nothing matches", async () => {
    const botId = await shop();
    expect(await search(botId, "xilófono quokka")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["xilofono", "quokka"] });
  });

  it("looks for a word no row holds only near the start of each row, where it is forgiven as a typo", async () => {
    const { botId } = await newBot();
    // Past the first 300 characters of DS-1's text: the whole query was compared with all of it, which in a catalogue
    // of long rows let almost every row through and took seconds (QA of 1.0.6).
    const filler = "Texto de relleno sobre el producto, su embalaje y su garantía. ".repeat(6);
    await importFile(admin, botId, csvFile(["sku", "name", "description"], [["PL-1", "Peluche quokka", "Suave"], ["DS-1", "Taza", `${filler} Dibujo de un quokka.`]]));
    // «quokkas» is in no row: a typo of «quokka» at the start of PL-1.
    expect(await refsOf(botId, "quokkas")).toEqual(["PL-1"]);
    expect((await similarRows(admin, { botId, search: "quokkas" })).map((row) => row.ref)).toEqual(["PL-1"]);
    expect(await search(botId, "holográfico")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["holografico"] });
  });

  it("takes a word as a typo of a word of the catalogue, not of a reference that starts like it", async () => {
    const { botId } = await newBot();
    // 30 references «lamp-0nn» are as close to «lampra» as «lámpara» is, and came first by their letters.
    const lamps = Array.from({ length: 30 }, (_, i) => [`LAMP-${String(i + 1).padStart(3, "0")}`, "Lámpara de pie"]);
    await importFile(admin, botId, csvFile(["sku", "name"], lamps));
    expect((await search(botId, "lampra")).total).toBe(30);
  });

  it("forgives a typo of a word of a column once it is searched (the words follow the rows the columns rewrite)", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name", "notes"], [["A-1", "Taza", "quokka"], ["A-2", "Plato", "wombat"]]));
    const searchable = async (on: boolean) => {
      const columns = (await getCatalogue(admin, botId))!.columns;
      await updateColumns(admin, { botId, columns: columns.map((c) => (c.key === "notes" ? { ...c, searchable: on } : c)), remove: [], confirmRemove: false });
    };
    await searchable(false);
    expect(await search(botId, "quokkas")).toMatchObject({ total: 0, missingWords: ["quokkas"] });
    await searchable(true);
    expect(await refsOf(botId, "quokkas")).toEqual(["A-1"]);
  });

  it("follows the words of one row's save or deletion without reading the others", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "Taza"], ["A-2", "Plato"]]));
    const { id } = await upsertRow(admin, { botId, values: { sku: "A-3", name: "Quokka" } });
    expect(await refsOf(botId, "quokkas")).toEqual(["A-3"]);
    await upsertRow(admin, { botId, rowId: id, values: { sku: "A-3", name: "Koala" } });
    expect(await search(botId, "quokkas")).toMatchObject({ total: 0, missingWords: ["quokkas"] });
    expect(await refsOf(botId, "koalas")).toEqual(["A-3"]);
    await deleteRow(admin, { botId, rowId: id });
    expect(await search(botId, "koalas")).toMatchObject({ total: 0, missingWords: ["koalas"] });
    const [current] = await getDb().execute<{ ok: boolean }>(sql`select words_version = version as ok from cat_catalogues where bot_id = ${botId}`);
    expect(current?.ok).toBe(true);
  });

  it("does not take the word the 300-character cut splits as a word of the catalogue", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "zz"]]));
    const [{ text } = { text: "" }] = await getDb().execute<{ text: string }>(sql`select search_text as text from cat_rows where bot_id = ${botId}`);
    // «quokkaland» starts 5 characters before the cut: the start of the text ends in «quokk».
    const name = `${"p".repeat(300 - 5 - text.indexOf("zz") - 1)} quokkaland`;
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", name]]));
    const [{ head } = { head: "" }] = await getDb().execute<{ head: string }>(sql`select left(search_text, 300) as head from cat_rows where bot_id = ${botId}`);
    expect(head.endsWith(" quokk")).toBe(true);
    // «quokki» is close to the cut «quokk», which is no word of the catalogue.
    expect(await search(botId, "quokki")).toMatchObject({ total: 0, missingWords: ["quokki"] });
  });

  it("records a failed search or lookup as an event and a log line, with its code and not the visitor's words", async () => {
    const { botId, clientId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "Taza"], ["A-2", "Plato"]]));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(cancelled());
    try {
      await expect(search(botId, "quokka")).rejects.toThrow(/^Catalogue search failed: 57014$/);
      // The lookup's only transaction is the one that suggests references.
      failing.mockRejectedValueOnce(cancelled());
      // The rows it had already read are answered, and the missing reference goes without suggestions.
      expect((await getByRefs(botId, ["quokka-1", "a-1"])).items).toEqual([
        { reference: "quokka-1", found: false, suggestions: [], containing: [] },
        { reference: "a-1", found: true, row: { ref: "A-1", values: { sku: "A-1", name: "Taza" } } },
      ]);
      expect(logged.mock.calls.map(([line]) => String(line))).toEqual([`Catalogue search of bot ${botId} failed: 57014`, `Catalogue lookup of bot ${botId} failed: 57014`]);
    } finally {
      failing.mockRestore();
      logged.mockRestore();
    }
    const events = await listEvents({ code: "catalogue.search_failed", clientId, limit: 5 });
    expect(events.items.map(({ level, subjectType, subjectId, data }) => ({ level, subjectType, subjectId, data }))).toEqual([
      { level: "warn", subjectType: "bot", subjectId: botId, data: { read: "lookup", errorCode: "57014" } },
      { level: "warn", subjectType: "bot", subjectId: botId, data: { read: "search", errorCode: "57014" } },
    ]);
  });
});

describe("catalogue: a long query", () => {
  it("ranks by the whole query, not only its first 8 words", async () => {
    const { botId } = await newBot();
    await importFile(
      admin,
      botId,
      csvFile(["sku", "description"], [
        ["A-1", "alpha bravo charlie delta echo foxtrot golf hotel india"],
        ["B-1", "alpha bravo charlie delta echo foxtrot golf hotel india juliet"],
      ]),
    );
    // Both hold the first 8 words; only B-1 holds the 10th, and A-1 sorts first by reference.
    expect(await refsOf(botId, "alpha bravo charlie delta echo foxtrot golf hotel india juliet")).toEqual(["B-1", "A-1"]);
  });
});

describe("catalogue: a number followed by a short word that is not a unit", () => {
  it("finds the same rows whichever goes first, the ones with both words ahead", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["ref", "nombre", "color", "talla"], [
      // Only this one holds «42 azul» as written: it must not hide the other blue one.
      ["Z-1", "Zapatilla 42 azul", "azul", "42"],
      ["Z-2", "Zapatilla Runner", "azul", "42"],
      ["Z-3", "Zapatilla Runner", "rojo", "42"],
      ["Z-4", "Zapatilla Runner", "azul", "38"],
      ["Z-5", "Zapatilla Runner", "blanco", "42"],
    ]));
    const refs = async (query: string) => (await search(botId, query)).rows.map((row) => row.ref);
    for (const query of ["42 azul", "azul 42", "zapatilla 42 azul"]) expect([query, ...(await refs(query)).slice(0, 2).toSorted()]).toEqual([query, "Z-1", "Z-2"]);
    expect((await refs("talla 42 rojo"))[0]).toBe("Z-3");
  });
});

describe("catalogue: a quantity matches with or without a space before its unit", () => {
  it("finds the unit written apart when the query glues it", async () => {
    const botId = await chargers();
    expect((await refsOf(botId, "cargador 15W 12V negro"))[0]).toBe("CH-15-NE-12V");
    expect((await refsOf(botId, "15W 12V")).slice(0, 2).toSorted()).toEqual(["CH-15-BL-12V", "CH-15-NE-12V"]);
    expect((await refsOf(botId, "15w")).slice(0, 3).toSorted()).toEqual(["CH-15-BL-12V", "CH-15-NE-12V", "CH-15-NE-24V"]);
    // The black 12 V rows (12, 15, 20, 24 and 30 W) come before the 24 V ones.
    expect((await refsOf(botId, "12v negro")).slice(0, 5).toSorted()).toEqual(["CH-12-ne", "CH-15-NE-12V", "CH-20-ne", "CH-24-ne", "CH-30-ne"]);
  });

  it("finds the unit glued when the query writes it apart", async () => {
    const botId = await chargers();
    expect((await refsOf(botId, "batería para bicicleta plegable 30 W 24 V blanco"))[0]).toBe("BT-30-BL-24V");
    expect((await refsOf(botId, "batería para bicicleta plegable 30W 24V blanco"))[0]).toBe("BT-30-BL-24V");
    expect((await refsOf(botId, "plegable 30 W 24 V negro"))[0]).toBe("BT-30-NE-24V");
  });

  it("ranks the row with every word above rows that only share some, whatever their reference", async () => {
    const botId = await chargers();
    // "CH-12-…" sort before "CH-15-…", and 30 W rows share the words "cargador portátil negro".
    expect((await refsOf(botId, "cargador portátil negro 15W 24V"))[0]).toBe("CH-15-NE-24V");
  });
});

describe("catalogue: hidden columns, odd queries and similar rows", () => {
  it("never searches a column hidden from the agent, in the agent's search or the panel's", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku", "name", "cost"], [["A-1", "Mug", "quokka"], ["B-2", "Cup", "wombat"]]));
    const columns = (await getCatalogue(admin, botId))!.columns;
    const flags = (cost: { agentVisible: boolean; searchable: boolean }) =>
      updateColumns(admin, { botId, columns: columns.map((c) => (c.key === "cost" ? { ...c, ...cost } : c)), remove: [], confirmRemove: false });
    expect((await search(botId, "quokka")).total).toBe(1);

    await flags({ agentVisible: false, searchable: true });
    expect(await search(botId, "quokka")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["quokka"] });
    expect((await search(botId, "cup")).rows.map((row) => row.ref)).toEqual(["B-2"]);
    expect((await listRows(admin, { botId, search: "quokka", limit: 5 })).total).toBe(0);
    expect(await similarRows(admin, { botId, search: "quokka" })).toEqual([]);
    // The value is still stored and shown to the panel; the agent never gets the column.
    expect((await listRows(admin, { botId, search: "A-1", limit: 5 })).items[0]?.values.cost).toBe("quokka");
    expect(JSON.stringify((await search(botId, "A-1")).rows)).not.toContain("quokka");

    // Showing it again, with searchable on, makes it findable; showing it without searchable does not.
    await flags({ agentVisible: true, searchable: true });
    expect((await search(botId, "quokka")).total).toBe(1);
    await flags({ agentVisible: true, searchable: false });
    expect((await search(botId, "quokka")).total).toBe(0);
  });

  it("answers a query that folds to nothing, has a NUL or a lone surrogate, or a limit that is not a number", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, productsFile());
    for (const query of ["\u0301\u0301\u0301", "\u0000", "abc\ud800", "\0\0\0"]) {
      expect(await search(botId, query)).toMatchObject({ rows: expect.any(Array) });
      expect(await getByRef(botId, query)).toMatchObject({ found: false });
    }
    expect(await search(botId, "\u0301\u0301\u0301")).toEqual({ total: 0, hasMore: false, rows: [] });
    expect((await search(botId, "ABC\u0000-1001")).rows[0]?.ref).toBe("ABC-1001");
    for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, -3]) {
      expect((await search(botId, "hexagonal", { limit })).rows.length).toBeGreaterThan(0);
    }
  });

  it("lists at most 20 lines of a repeated reference in the preview", async () => {
    const { botId } = await newBot();
    const preview = await previewImport(admin, { botId, file: csvFile(["ref", "n"], Array.from({ length: 30 }, (_, i) => ["DUP-1", String(i)])) });
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]).toMatchObject({ code: "duplicate_ref", line: 2 });
    expect(preview.errors[0]?.lines).toEqual(Array.from({ length: 20 }, (_, i) => i + 2));
  });

  it("does not make a prepared import stale when the admin switches the agent", async () => {
    const { botId } = await newBot();
    const prepared = await previewImport(admin, { botId, file: productsFile() });
    await setAgentEnabled(admin, botId, false);
    expect((await getImport(admin, { botId, importId: prepared.importId }))?.stale).toBeNull();
    expect((await applyImport(admin, { botId, importId: prepared.importId, options: prepared.options, confirmLargeDelete: false })).counts.inserted).toBe(5);
  });

  it("suggests similar rows when a search matches none: a typo of a reference or of a word, within the scope", async () => {
    const mine = await newBot();
    await importFile(admin, mine.botId, csvFile(["sku", "name"], [["CAND-07-U90", "Candado reforzado exterior"], ["CAND-08-U60", "Candado reforzado interior"], ["CAJA-01", "Caja de empalmes"]]));
    expect((await listRows(admin, { botId: mine.botId, search: "TRIA-007", limit: 5 })).total).toBe(0);
    const refs = async (term: string, scope: Scope = admin, botId = mine.botId) => (await similarRows(scope, { botId, search: term })).map((row) => row.ref);
    expect((await refs("CAND-07-U90"))[0]).toBe("CAND-07-U90");
    expect(await refs("CADN-07-U90")).toContain("CAND-07-U90");
    expect((await refs("cando reforzado exteriror"))[0]).toBe("CAND-07-U90");
    expect(await refs("zzzzzzzz")).toEqual([]);
    expect(await refs("ti")).toEqual([]);
    expect(await refs("\u0301\u0301\u0301")).toEqual([]);
    expect((await similarRows(admin, { botId: mine.botId, search: "candado", limit: 1 })).length).toBe(1);
    expect(await fieldsOf(similarRows(admin, { botId: mine.botId, search: "x".repeat(201) }))).toEqual({ search: "too_long" });

    // Another client sees nothing, exactly as for a bot that does not exist.
    const other = await newBot();
    expect(await refs("CADN-07-U90", other.client)).toEqual([]);
    expect(await refs("CADN-07-U90", other.client, other.botId)).toEqual([]);
    expect(await refs("CADN-07-U90", mine.client)).toContain("CAND-07-U90");
    expect(await refs("CADN-07-U90", admin, randomUUID())).toEqual([]);
    expect(await refs("CADN-07-U90", admin, "nope")).toEqual([]);
  });
});

/** `count` rows after the catalogue's own, with references that sort as their number. */
const fillRows = (botId: string, count: number) =>
  getDb().execute(sql`
    insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text)
    select ${botId}::uuid, ref, ref, ref, jsonb_build_object('sku', ref), 'h', ref
    from (select 'r' || lpad(n::text, 5, '0') as ref from generate_series(1, ${count}::int) as n) as refs`);

describe("catalogue: export", () => {
  it("writes the BOM, the reference first, the columns in order and the rows by reference, byte for byte", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["name", "sku", "note"], [["Dos; y más", "b-2", ""], ["Uno", "A-1", "=1+1"]]), { refColumn: "sku" });
    const exported = await exportCsv(admin, botId, { delimiter: ";" });
    expect(await csvOf(exported)).toBe("\uFEFFsku;name;note\r\nA-1;Uno;'=1+1\r\nb-2;\"Dos; y más\";\r\n");
  });

  it("reads a catalogue of several batches completely and in order, also when the last one is full", async () => {
    for (const count of [2_500, 2_000]) {
      const { botId } = await newBot();
      await importFile(admin, botId, csvFile(["sku"], []));
      await fillRows(botId, count);
      const expected = Array.from({ length: count }, (_, i) => `r${String(i + 1).padStart(5, "0")}`);
      const csv = await csvOf(await exportCsv(admin, botId, { delimiter: "," }));
      expect(csv).toBe(`\uFEFFsku\r\n${expected.join("\r\n")}\r\n`);
    }
  });

  it("fails instead of mixing two states when the catalogue changes while it is read", async () => {
    const { botId } = await newBot();
    await importFile(admin, botId, csvFile(["sku"], []));
    await fillRows(botId, 1_500);
    const exported = await exportCsv(admin, botId, { delimiter: "," });
    if (!exported) throw new Error("no export");
    await exported.chunks.next();
    await exported.chunks.next();
    await upsertRow(admin, { botId, values: { sku: "a-new" } });
    await expect(exported.chunks.next()).rejects.toThrow(`catalogue of bot ${botId} changed during the export`);
  });
});

const bytesOf = async (botId: string) => {
  const [row] = await getDb().execute<{ total: string }>(sql`select coalesce(sum(octet_length(data::text)), 0) as total from cat_rows where bot_id = ${botId}::uuid`);
  return Number(row?.total);
};

/** A catalogue of `sku, name` with one row "A-1", filled by SQL (past the cell limit) up to `total` bytes of data. */
async function catalogueOf(total: number) {
  const { botId } = await newBot();
  await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "abc"]]));
  const parts = 8;
  // {"sku": "fill-0", "name": ""} is 29 bytes.
  const pad = total - (await bytesOf(botId)) - parts * 29;
  for (let n = 0; n < parts; n++) {
    const length = Math.floor(pad / parts) + (n < pad % parts ? 1 : 0);
    await getDb().execute(sql`
      insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text)
      values (${botId}::uuid, ${`fill-${n}`}, ${`fill-${n}`}, ${`fill${n}`}, jsonb_build_object('sku', ${`fill-${n}`}::text, 'name', repeat('x', ${length}::int)), 'h', '')`);
  }
  expect(await bytesOf(botId)).toBe(total);
  const rowId = (await listRows(admin, { botId, search: "a-1", limit: 1 })).items[0]?.id as string;
  return { botId, rowId };
}

describe("catalogue: the size limit of a catalogue's data", () => {
  const LIMIT = CATALOGUE_LIMITS.maxDataBytes;
  const tooLarge = new ConflictError("catalogue_too_large");

  it("measures a row as Postgres writes it, escapes and accents included", async () => {
    const samples: Array<Record<string, string>> = [{}, { sku: "A-1" }, { sku: 'q"\\', "ñ é": "line\none\ttab\r\u0001\u001f\u007f € 😀 \u2028" }];
    for (const data of samples) {
      const [row] = await getDb().execute<{ bytes: number }>(sql`select octet_length(${JSON.stringify(data)}::jsonb::text) as bytes`);
      expect(storedBytes(data)).toBe(row?.bytes);
    }
  });

  it("lets a row save fill the limit exactly and refuses the byte after it", async () => {
    // The new row {"sku": "B-2"} weighs 14 bytes.
    const { botId } = await catalogueOf(LIMIT - 14);
    expect(await errorOf(upsertRow(admin, { botId, values: { sku: "B-22" } }))).toEqual(tooLarge);
    await upsertRow(admin, { botId, values: { sku: "B-2" } });
    expect(await bytesOf(botId)).toBe(LIMIT);
  });

  it("keeps a catalogue already over the limit readable, shrinkable and exportable, and refuses what grows it", async () => {
    const { botId, rowId } = await catalogueOf(LIMIT + 1_000);
    const version = (await getCatalogue(admin, botId))?.version;
    expect(await errorOf(upsertRow(admin, { botId, values: { sku: "B-2" } }))).toEqual(tooLarge);
    expect(await errorOf(upsertRow(admin, { botId, rowId, values: { sku: "A-1", name: "abcd" } }))).toEqual(tooLarge);
    expect((await getCatalogue(admin, botId))?.version).toBe(version);

    await upsertRow(admin, { botId, rowId, values: { sku: "A-1", name: "xyz" } });
    await upsertRow(admin, { botId, rowId, values: { sku: "A-1", name: "x" } });
    expect((await csvOf(await exportCsv(admin, botId, { delimiter: "," }))).length).toBeGreaterThan(LIMIT);
    await deleteRow(admin, { botId, rowId });
    const columns = ["sku", "name"].map((key) => ({ key, label: key, agentVisible: true, searchable: true }));
    await updateColumns(admin, { botId, columns, remove: ["name"], confirmRemove: true });
    expect(await bytesOf(botId)).toBeLessThan(1_000);
  }, 60_000);

  it("says in the preview that an import would grow past the limit, and applies nothing", async () => {
    const { botId } = await catalogueOf(LIMIT - 10);
    const preview = await previewImport(admin, { botId, file: csvFile(["sku", "name"], [["B-2", "more"]]) });
    expect(preview.exceedsSizeLimit).toBe(true);
    const apply = (importId: string, options: ImportOptions) => applyImport(admin, { botId, importId, options, confirmLargeDelete: true });
    expect(await errorOf(apply(preview.importId, preview.options))).toEqual(tooLarge);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(9);

    // The same file fits once the rows it does not bring are deleted.
    const replacing = await reviewImport(admin, { botId, importId: preview.importId, options: { ...preview.options, deleteMissingRows: true } });
    expect(replacing.exceedsSizeLimit).toBe(false);
    await apply(replacing.importId, replacing.options);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(1);
  }, 60_000);

  it("applies an import that does not grow a catalogue already over the limit", async () => {
    const { botId } = await catalogueOf(LIMIT + 1_000);
    const same = await importFile(admin, botId, csvFile(["sku", "name"], [["A-1", "xyz"]]));
    expect(same.preview.exceedsSizeLimit).toBe(false);
    expect(same.result.counts.updated).toBe(1);
  }, 60_000);
});
