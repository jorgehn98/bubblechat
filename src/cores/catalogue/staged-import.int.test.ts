import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { parseCsv, toCsv, type CsvSource } from "@/platform/csv";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, InvalidInputError, type Scope } from "@/platform/domain";

import { applyImport, getCatalogue, getImport, ImportFileError, listImportLines, listRows, previewImport, reviewImport, updateColumns, upsertRow, type ImportListKind, type ImportOptions } from ".";
import { diffImport, type CurrentRow } from "./internal/diff.test-kit";
import { CATALOGUE_LIMITS } from "./internal/limits";
import { cleanText } from "./internal/normalize";
import { exceedsDataLimit } from "./internal/rules";
import { purgeStaleImports } from "./internal/stale-imports";
import { catImportRows, catImports } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);
async function newBot() {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, systemPrompt: "p", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;
  return { clientId, botId, client: asClient(clientId) };
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const csv = (headers: string[], rows: string[][]) => ({ name: "catalogue.csv", bytes: utf8(toCsv(headers, rows, { delimiter: "," })) });
const errorOf = async (promise: Promise<unknown>) => ((await promise.then(() => undefined, (e: unknown) => e)) as Error | undefined);

async function importFile(botId: string, upload: ReturnType<typeof csv>, change: Partial<ImportOptions> = {}) {
  const preview = await previewImport(admin, { botId, file: upload, options: change });
  await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: true });
  return preview;
}

const stagedLines = async (importId: string) => ((await getDb().execute<{ n: number }>(sql`select count(*)::int as n from cat_import_rows where import_id = ${importId}`))[0] as { n: number }).n;
const countOf = async (table: "cat_imports" | "cat_import_rows") => ((await getDb().execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${table}`)))[0] as { n: number }).n;

async function pages(botId: string, importId: string, kind: ImportListKind, scope: Scope = admin) {
  const out: Awaited<ReturnType<typeof listImportLines>>[] = [];
  let cursor: string | undefined;
  do {
    const page = await listImportLines(scope, { botId, importId, kind, cursor });
    out.push(page);
    cursor = page?.next ?? undefined;
  } while (cursor);
  return out;
}

describe("the statistics of the staging table", () => {
  it("are gathered by the app's own role, once the lines are staged, and not by the diff's transaction", async () => {
    const { botId } = await newBot();
    await previewImport(admin, { botId, file: csv(["sku", "name"], [["A1", "x"], ["B2", "y"]]) });
    // A manual ANALYZE of a table the role does not own would only warn and leave this empty.
    await vi.waitFor(async () => {
      const [row] = await getDb().execute<{ analyzed: boolean }>(sql`select last_analyze is not null as analyzed from pg_stat_user_tables where relname = 'cat_import_rows'`);
      expect(row?.analyzed).toBe(true);
    });
  });
});

describe("staged imports: the paged diff gives what the whole-file diff gives", () => {
  // A small deterministic generator: the same rounds on every run.
  let seed = 1_234_567;
  const random = (max: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % max;
  };
  const pick = <T,>(items: readonly T[]): T => items[random(items.length)] as T;

  const REFS = ["A1", "a1", " A1 ", "B2", "b-2", "C3", "D4", "É5", "e5", "F6", "G7", "H8", "I9", "J10", "K11", "L12", "M13", "N14", "O15", "P16", "Q17", "R18", "S19", "T20"];
  const WORDS = ["", "Mug", "Cup", "tornillo", "a, b", 'say "hi"', "line\nbreak", "ñandú", "0.5", "x".repeat(30)];

  function randomFile(headers: string[]): string[][] {
    return Array.from({ length: random(45) }, () => {
      const ref = random(30) === 0 ? "x".repeat(201) : random(18) === 0 ? "" : pick(REFS);
      const cells = headers.map((header) => (header === "sku" ? ref : pick(WORDS)));
      const shape = random(14);
      if (shape === 0) return cells.slice(0, Math.max(1, cells.length - 1 - random(2)));
      if (shape === 1) return [...cells, "extra"];
      return cells;
    });
  }

  const columnSets = [
    ["sku", "name", "price"],
    ["sku", "name"],
    ["name", "sku", "price", "note"],
    ["sku", "price", "note", "extra"],
    ["sku"],
  ];

  it("matches the counts, the first lines of every list, the columns and the size check, and writes the rows the reference diff writes", async () => {
    for (let round = 0; round < 50; round++) {
      const { botId } = await newBot();
      const seeded = random(3) > 0;
      if (seeded) {
        const headers = pick(columnSets);
        const base = randomFile(headers).filter((cells) => cells.length === headers.length && cells[headers.indexOf("sku")] !== "" && cells[headers.indexOf("sku")]!.length <= 200);
        // The file may repeat a reference: only a clean one can be applied as the base of the round.
        const unique = new Map(base.map((cells) => [cells[headers.indexOf("sku")]!.toLowerCase().trim(), cells]));
        await importFile(botId, csv(headers, [...unique.values()]));
        // A column hidden from the agent is left out of the searched text of every row written.
        const columns = (await getCatalogue(admin, botId))?.columns ?? [];
        if (random(3) === 0 && columns.length > 1) {
          await updateColumns(admin, { botId, columns: columns.map((column, index) => ({ ...column, agentVisible: index !== 1 })), remove: [], confirmRemove: false });
        }
      }
      const headers = pick(columnSets);
      const rows = randomFile(headers);
      const options: Partial<ImportOptions> = { deleteMissingRows: random(2) === 0, removeMissingColumns: random(2) === 0 };
      const detail = JSON.stringify({ round, seeded, headers, options });

      const catalogue = await getCatalogue(admin, botId);
      const current = (
        await getDb().execute<{ id: string; ref_norm: string; content_hash: string; bytes: number; data: Record<string, string> }>(
          sql`select id, ref_norm, content_hash, octet_length(data::text) as bytes, data from cat_rows where bot_id = ${botId}`,
        )
      ).map((row): CurrentRow => ({ id: row.id, refNorm: row.ref_norm, contentHash: row.content_hash, bytes: row.bytes, data: row.data }));

      const upload = csv(headers, rows);
      const preview = await previewImport(admin, { botId, file: upload, options });
      // The lines of the file as the parser numbers them: a cell with a line break takes two.
      const parsed = parseCsv(upload.bytes, CATALOGUE_LIMITS, { unescapeFormulas: true });
      const expected = diffImport({
        columns: catalogue?.columns ?? [],
        current,
        headers,
        rows: parsed.rows.map((row) => ({ line: row.line, cells: row.cells.map(cleanText) })),
        options: preview.options,
      });

      const stagedCount = await stagedLines(preview.importId);
      // One object each side: a difference prints with the round that made it.
      expect({
        detail,
        counts: preview.counts,
        errorCount: preview.errorCount,
        errors: preview.errors,
        ignoredLines: preview.ignoredLines,
        shortLines: preview.shortLines,
        shortLineCount: preview.shortLineCount,
        columns: [preview.newColumns, preview.missingColumns],
        largeDelete: preview.largeDelete,
        currentRows: preview.currentRows,
        exceedsSizeLimit: preview.exceedsSizeLimit,
        fileLines: preview.file.lines,
        staged: stagedCount,
      }).toEqual({
        detail,
        counts: expected.counts,
        errorCount: expected.errors.length,
        errors: expected.errors.slice(0, 20).map((error) => ({ ...error, ...(error.lines ? { lines: error.lines.slice(0, 20) } : {}) })),
        ignoredLines: expected.ignoredLines.slice(0, 20),
        shortLines: expected.shortLines.slice(0, 20),
        shortLineCount: expected.shortLines.length,
        columns: [expected.newColumns, expected.missingColumns],
        largeDelete: expected.largeDelete,
        currentRows: current.length,
        exceedsSizeLimit: exceedsDataLimit(expected.bytesBefore, expected.bytesAfter),
        fileLines: rows.length,
        staged: rows.length,
      });

      if (expected.errors.length > 0) continue;
      await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: true });
      const stored = new Map(
        (await getDb().execute<{ id: string; ref_norm: string; ref: string; data: Record<string, string>; content_hash: string; search_text: string }>(
          sql`select id, ref_norm, ref, data, content_hash, search_text from cat_rows where bot_id = ${botId}`,
        )).map((row) => [row.ref_norm, row]),
      );
      const written = [...expected.inserts, ...expected.updates].map((write) => ({ ref: write.ref, data: write.data, content_hash: write.contentHash, search_text: write.searchText }));
      expect({ detail, written: [...expected.inserts, ...expected.updates].map((write) => stored.get(write.refNorm)).map((row) => row && { ref: row.ref, data: row.data, content_hash: row.content_hash, search_text: row.search_text }) }).toEqual({ detail, written });
      const kept = new Set([...stored.values()].map((row) => row.id));
      expect({ detail, deletedGone: expected.deleteIds.every((id) => !kept.has(id)), size: stored.size, staged: await stagedLines(preview.importId) }).toEqual({
        detail,
        deletedGone: true,
        size: current.length + expected.counts.inserted - expected.counts.deleted,
        staged: 0,
      });
    }
  }, 120_000);
});

async function bigImport() {
  const { botId, client } = await newBot();
  await importFile(botId, csv(["sku", "name"], Array.from({ length: 60 }, (_, i) => [`OLD-${String(i).padStart(2, "0")}`, `old ${i}`])));
  const rows = [
    // 45 new rows, 15 changed ones and 5 unchanged, in the file's order.
    ...Array.from({ length: 45 }, (_, i) => [`NEW-${String(i).padStart(2, "0")}`, `new ${i}`]),
    ...Array.from({ length: 15 }, (_, i) => [`OLD-${String(i).padStart(2, "0")}`, `changed ${i}`]),
    ...Array.from({ length: 5 }, (_, i) => [`OLD-${String(15 + i).padStart(2, "0")}`, `old ${15 + i}`]),
    ["", "no reference"],
    ["  ", "blank"],
  ];
  const preview = await previewImport(admin, { botId, file: csv(["sku", "name"], rows), options: { deleteMissingRows: true } });
  return { botId, client, preview };
}

describe("staged imports: pages of the preview", () => {
  it("lists what will be inserted, updated, ignored and deleted twenty at a time, in the order of the file (the deleted by reference)", async () => {
    const { botId, preview } = await bigImport();
    expect(preview.counts).toEqual({ inserted: 45, updated: 15, unchanged: 5, deleted: 40, ignored: 2 });

    const inserted = await pages(botId, preview.importId, "inserted");
    expect(inserted.map((page) => page?.items.length)).toEqual([20, 20, 5]);
    expect(inserted.at(-1)?.next).toBeNull();
    expect(inserted.flatMap((page) => page?.items ?? []).map((item) => [item.line, item.ref])).toEqual(
      Array.from({ length: 45 }, (_, i) => [i + 2, `NEW-${String(i).padStart(2, "0")}`]),
    );
    expect(inserted[0]?.items[0]).toEqual({ line: 2, ref: "NEW-00", cells: ["NEW-00", "new 0"] });

    const updated = await pages(botId, preview.importId, "updated");
    expect(updated.flatMap((page) => page?.items ?? []).map((item) => item.ref)).toEqual(Array.from({ length: 15 }, (_, i) => `OLD-${String(i).padStart(2, "0")}`));
    const ignored = await pages(botId, preview.importId, "ignored");
    expect(ignored.flatMap((page) => page?.items ?? []).map((item) => item.line)).toEqual([67, 68]);

    const deleted = await pages(botId, preview.importId, "deleted");
    expect(deleted.map((page) => page?.items.length)).toEqual([20, 20]);
    expect(deleted.flatMap((page) => page?.items ?? []).map((item) => [item.line, item.ref])).toEqual(
      Array.from({ length: 40 }, (_, i) => [null, `OLD-${String(20 + i).padStart(2, "0")}`]),
    );
    expect((await pages(botId, preview.importId, "errors"))[0]).toMatchObject({ items: [], next: null });
  });

  it("lists the lines that block, one entry per error, with the first lines of a repeated reference", async () => {
    const { botId } = await newBot();
    const rows = [
      ...Array.from({ length: 25 }, (_, i) => [`R-${i}`, "ok", ""]),
      ["DUP", "a"],
      ["dup ", "b"],
      ["x".repeat(201), "long"],
      ["COLS", "a", "b", "c", "d"],
      ...Array.from({ length: 24 }, () => ["DUP", "again"]),
    ];
    const preview = await previewImport(admin, { botId, file: csv(["sku", "name", "note"], rows) });
    expect(preview.errorCount).toBe(3);
    const errors = (await pages(botId, preview.importId, "errors"))[0];
    expect(errors?.items.map((item) => [item.line, item.code])).toEqual([
      [27, "duplicate_ref"],
      [29, "ref_too_long"],
      [30, "column_count"],
    ]);
    expect(errors?.items.map((item) => item.ref)).toEqual(["DUP", `${"x".repeat(60)}…`, ""]);
    // 26 lines repeat the reference; the entry names the first 20.
    expect(errors?.items[0]?.lines).toHaveLength(20);
    expect(errors?.items[0]?.lines?.[0]).toBe(27);
  });

  it("refuses a cursor that does not look like one, and answers null for an import that is not there or not the caller's", async () => {
    const { botId, client, preview } = await bigImport();
    for (const [kind, cursor] of [["inserted", "abc"], ["inserted", "0"], ["errors", "3"], ["errors", "3:9"], ["inserted", "9999999999"], ["errors", "2147483648:1"], ["deleted", ""]] as const) {
      expect(await errorOf(listImportLines(admin, { botId, importId: preview.importId, kind, cursor })), `${kind} ${cursor}`).toBeInstanceOf(InvalidInputError);
    }
    expect(await listImportLines(admin, { botId, importId: randomUUID(), kind: "inserted" })).toBeNull();
    expect(await listImportLines(admin, { botId, importId: "not-a-uuid", kind: "inserted" })).toBeNull();
    const stranger = await newBot();
    expect(await listImportLines(stranger.client, { botId, importId: preview.importId, kind: "inserted" })).toBeNull();
    expect((await listImportLines(client, { botId, importId: preview.importId, kind: "inserted" }))?.items).toHaveLength(20);
    // Not a bot of the caller: the same answer, and not an error.
    expect(await listImportLines(stranger.client, { botId: stranger.botId, importId: preview.importId, kind: "inserted" })).toBeNull();
  });

  it("has no lines to list once the import is applied or when it expired, and the lists follow a review with other options", async () => {
    const { botId, preview } = await bigImport();
    const kept = await reviewImport(admin, { botId, importId: preview.importId, options: { ...preview.options, deleteMissingRows: false } });
    expect(kept.counts.deleted).toBe(0);
    expect((await listImportLines(admin, { botId, importId: preview.importId, kind: "deleted" }))?.items).toEqual([]);
    await applyImport(admin, { botId, importId: preview.importId, options: kept.options, confirmLargeDelete: false });
    expect(await listImportLines(admin, { botId, importId: preview.importId, kind: "inserted" })).toEqual({ kind: "inserted", items: [], next: null });
    const next = await previewImport(admin, { botId, file: csv(["sku"], [["ONLY"]]) });
    await getDb().update(catImports).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(catImports.id, next.importId));
    expect(await listImportLines(admin, { botId, importId: next.importId, kind: "inserted" })).toBeNull();
  });
});

describe("staged imports: reference column, failures and the lock", () => {
  it("reads the references again when an empty catalogue changes its reference column on review", async () => {
    const { botId } = await newBot();
    const rows = [["1", "A"], ["2", "A"], ["3", "B"]];
    const first = await previewImport(admin, { botId, file: csv(["id", "code"], rows), options: { refColumn: "code" } });
    expect(first).toMatchObject({ errorCount: 1, counts: { inserted: 1 } });
    const reviewed = await reviewImport(admin, { botId, importId: first.importId, options: { ...first.options, refColumn: "id" } });
    expect(reviewed).toMatchObject({ errorCount: 0, errors: [], counts: { inserted: 3 } });
    await applyImport(admin, { botId, importId: first.importId, options: reviewed.options, confirmLargeDelete: false });
    expect((await getCatalogue(admin, botId))?.refKey).toBe("id");
    expect((await listRows(admin, { botId, limit: 10 })).items.map((row) => row.ref)).toEqual(["1", "2", "3"]);
  });

  it("keeps the previous prepared import, and leaves nothing staged, when a file fails after lines were staged", async () => {
    const { botId } = await newBot();
    const previous = await previewImport(admin, { botId, file: csv(["sku"], [["KEEP"]]) });
    const staged = await countOf("cat_import_rows");
    const imports = await countOf("cat_imports");
    const lines = Array.from({ length: 3500 }, (_, i) => `R-${i}`);
    // A cell over 5,000 characters on line 3,002, after three batches of 1,000 were written.
    lines[3000] = "x".repeat(5001);
    const error = await errorOf(previewImport(admin, { botId, file: { name: "bad.csv", bytes: utf8(`sku\n${lines.join("\n")}\n`) } }));
    expect(error).toEqual(new ImportFileError("cell_too_long", 3002));
    expect(await countOf("cat_import_rows")).toBe(staged);
    expect(await countOf("cat_imports")).toBe(imports);
    expect(await getImport(admin, { botId, importId: previous.importId })).toMatchObject({ stale: null, status: "prepared" });
    expect((await applyImport(admin, { botId, importId: previous.importId, options: previous.options, confirmLargeDelete: false })).counts.inserted).toBe(1);
  });

  it("rolls the whole apply back, and keeps the import ready to be applied again, when a line no longer does what it was recorded to do", async () => {
    const { botId } = await newBot();
    await importFile(botId, csv(["sku", "name"], Array.from({ length: 30 }, (_, i) => [`OLD-${i}`, "old"])));
    const preview = await previewImport(admin, {
      botId,
      file: csv(["sku", "name"], [...Array.from({ length: 1500 }, (_, i) => [`NEW-${i}`, "new"]), ["OLD-0", "changed"]]),
      options: { deleteMissingRows: true },
    });
    expect(preview.counts).toMatchObject({ inserted: 1500, updated: 1, deleted: 29 });
    // The last line is an update of a row that is not there: the apply meets it after the deletions and two full pages.
    await getDb().execute(sql`update cat_import_rows set row_id = gen_random_uuid() where import_id = ${preview.importId} and action = 2`);
    const before = await getCatalogue(admin, botId);
    expect(await errorOf(applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: true }))).toEqual(new ConflictError("stale_import"));
    expect(await getCatalogue(admin, botId)).toEqual(before);
    expect(await getImport(admin, { botId, importId: preview.importId })).toMatchObject({ status: "prepared", stale: null });
    expect(await stagedLines(preview.importId)).toBe(1501);

    // The way back is the review, which plans again; the apply then goes through, once.
    const reviewed = await reviewImport(admin, { botId, importId: preview.importId, options: preview.options });
    const result = await applyImport(admin, { botId, importId: preview.importId, options: reviewed.options, confirmLargeDelete: true });
    expect(result.counts).toMatchObject({ inserted: 1500, updated: 1, deleted: 29 });
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(1501);
    expect(await applyImport(admin, { botId, importId: preview.importId, options: reviewed.options, confirmLargeDelete: true })).toEqual(result);
  });

  it("does not hold the bot's lock while the file arrives: a row can be saved meanwhile, and the preview is built on it", async () => {
    const { botId } = await newBot();
    await importFile(botId, csv(["sku", "name"], [["A", "a"]]));
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => (release = resolve));
    const body = utf8("sku,name\nA,a\nB,b\nC,c\n");
    const source: CsvSource = {
      size: body.length,
      async *open() {
        yield body.subarray(0, 12);
        await stalled;
        yield body.subarray(12);
      },
    };
    const preview = previewImport(admin, { botId, file: { name: "slow.csv", source } });
    // The first pass over the file (the encoding) stalls: the second would have started the staging.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await upsertRow(admin, { botId, values: { sku: "MEANWHILE", name: "saved while the file arrives" } });
    release();
    const ready = await preview;
    expect(ready.stale).toBeNull();
    expect(ready).toMatchObject({ counts: { inserted: 2, unchanged: 1 }, currentRows: 2 });
  });

  it("keeps exactly one prepared import when two uploads of one bot finish together, and no staged line of the other", async () => {
    const { botId } = await newBot();
    const upload = csv(["sku"], Array.from({ length: 1200 }, (_, i) => [`R-${i}`]));
    const [a, b] = await Promise.all([previewImport(admin, { botId, file: upload }), previewImport(admin, { botId, file: upload })]);
    const alive = [a, b].filter((preview) => preview.importId !== undefined);
    expect(alive).toHaveLength(2);
    const rows = await getDb().select({ id: catImports.id, status: catImports.status }).from(catImports).where(eq(catImports.botId, botId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("prepared");
    const [winner] = rows;
    expect(await stagedLines(winner?.id as string)).toBe(1200);
    const loser = [a, b].find((preview) => preview.importId !== winner?.id);
    expect(await getImport(admin, { botId, importId: loser?.importId as string })).toBeNull();
    expect(await stagedLines(loser?.importId as string)).toBe(0);
  });
});

const insertStaging = (id: string, bot: string, expires: ReturnType<typeof sql>) =>
      getDb().insert(catImports).values({ id, botId: bot, file: { name: "x.csv", encoding: "utf-8", delimiter: ",", lines: 0, columns: 1 }, headers: ["sku"], options: { refColumn: "sku", deleteMissingRows: false, removeMissingColumns: false }, refIndex: 0, preview: {}, baseVersion: 0, status: "staging", expiresAt: expires });;

describe("staged imports: cleanup", () => {
  it("sweeps a staging import its upload never finished, with its lines, and leaves the ones within their hour", async () => {
    const { botId } = await newBot();
    const live = await newBot();
    const stale = randomUUID();
    const fresh = randomUUID();
    // A catalogue record each: the import's key.
    await previewImport(admin, { botId, file: csv(["sku"], [["A"]]) });
    await previewImport(admin, { botId: live.botId, file: csv(["sku"], [["A"]]) });
    await insertStaging(stale, botId, sql`now() - interval '1 second'`);
    await insertStaging(fresh, live.botId, sql`now() + interval '1 minute'`);
    for (const id of [stale, fresh]) await getDb().insert(catImportRows).values({ importId: id, line: 2, cells: ["A"], refNorm: "a" });

    const before = await countOf("cat_imports");
    const { deleted } = await purgeStaleImports();
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await countOf("cat_imports")).toBeLessThan(before);
    expect(await stagedLines(stale)).toBe(0);
    expect(await stagedLines(fresh)).toBe(1);
    expect(await getDb().select({ id: catImports.id }).from(catImports).where(eq(catImports.id, fresh))).toHaveLength(1);
  });
});
