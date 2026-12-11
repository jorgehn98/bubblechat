import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { toCsv } from "@/platform/csv";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { applyImport, exportCsv, getByRefs, getCatalogue, previewImport, search } from ".";

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const ROWS = 7_000;
const WORDS = ["tornillo", "tuerca", "arandela", "llave", "taladro", "broca", "lija", "cinta", "sierra", "martillo"];

/** A synthetic catalogue of generic parts: 7,000 rows, 8 columns, semicolon-separated like a Spanish Excel export. */
function syntheticFile() {
  const headers = ["sku", "name", "description", "category", "price", "stock", "brand", "notes"];
  const rows = Array.from({ length: ROWS }, (_, i) => [
    `PRT-${String(i).padStart(5, "0")}`,
    `${WORDS[i % WORDS.length]} modelo ${i}`,
    `Pieza de ejemplo número ${i} para pruebas de importación; incluye ñ, é y comas, y saltos\nde línea`,
    `cat-${i % 40}`,
    String((i % 997) / 10),
    String(i % 50),
    `marca ${i % 25}`,
    "-".repeat(i % 7),
  ]);
  return { name: "synthetic.csv", bytes: new TextEncoder().encode(toCsv(headers, rows, { delimiter: ";" })) };
}

async function measure<T>(run: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await run();
  return [value, Math.round(performance.now() - start)];
}

it("previews and applies a 7,000-row file well within 30 s, and the second import changes nothing", async () => {
  const clientId = (await createClient(admin, { name: "Timing client" })).id;
  const botId = (await createBot(admin, { clientId, name: "Timing bot", systemPrompt: "x", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;
  const upload = syntheticFile();
  const [first, previewMs] = await measure(() => previewImport(admin, { botId, file: upload }));
  expect(first.counts.inserted).toBe(ROWS);
  const [, applyMs] = await measure(() => applyImport(admin, { botId, importId: first.importId, options: first.options, confirmLargeDelete: false }));
  expect((await getCatalogue(admin, botId))?.rowCount).toBe(ROWS);

  const [second, againPreviewMs] = await measure(() => previewImport(admin, { botId, file: upload }));
  expect(second.counts).toEqual({ inserted: 0, updated: 0, unchanged: ROWS, deleted: 0, ignored: 0 });
  const [applied, againApplyMs] = await measure(() => applyImport(admin, { botId, importId: second.importId, options: second.options, confirmLargeDelete: false }));
  expect(applied.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: ROWS });

  const [exported, exportMs] = await measure(async () => {
    const file = await exportCsv(admin, botId, { delimiter: ";" });
    let csv = "";
    if (file) for await (const piece of file.chunks) csv += piece;
    return csv;
  });
  const [third] = await measure(() => previewImport(admin, { botId, file: { name: "export.csv", bytes: new TextEncoder().encode(exported) } }));
  expect(third.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: ROWS });

  const [found, searchMs] = await measure(() => search(botId, "taladr modelo 1234"));
  // Row 1234 is a "taladro"; the query misses a letter, and thousands of rows share the words.
  expect(found.rows.slice(0, 3).map((row) => row.ref)).toContain("PRT-01234");
  // A query that runs too long is cancelled by Postgres (57014, query_canceled) and surfaces as a coded error that carries no query text.
  const cancelled = await search(botId, "taladr modelo 1234", { statementTimeoutMs: 1 }).catch((error: unknown) => error as Error);
  expect(cancelled).toBeInstanceOf(Error);
  expect((cancelled as Error).message).toBe("Catalogue search failed: 57014");
  expect((cancelled as Error).cause).toBeUndefined();
  const [byRef, byRefMs] = await measure(() => getByRefs(botId, ["PRT-0123"]));
  expect(byRef.items[0]).toMatchObject({ found: false });

  process.stdout.write(
    `catalogue timing (${ROWS} rows): ${JSON.stringify({ previewMs, applyMs, againPreviewMs, againApplyMs, exportMs, searchMs, byRefMs })}\n`,
  );
  // A generous bound: the requirement is 30 s for the first preview plus apply.
  expect(previewMs + applyMs).toBeLessThan(30_000);
}, 120_000);

// No ceiling of rows per catalogue (owner's decision of 2026-12-10): the import still has to finish in reasonable time at 100,000 rows.
it("previews and applies a 100,000-row file, changes nothing the second time and exports it whole", async () => {
  const bigRows = 100_000;
  const headers = ["sku", "name", "description", "category", "price", "stock", "brand", "notes"];
  const rows = Array.from({ length: bigRows }, (_, i) => [
    `BIG-${String(i).padStart(6, "0")}`,
    `${WORDS[i % WORDS.length]} modelo ${i}`,
    `Pieza de ejemplo número ${i} para pruebas de importación`,
    `cat-${i % 40}`,
    String((i % 997) / 10),
    String(i % 50),
    `marca ${i % 25}`,
    "-".repeat(i % 7),
  ]);
  const upload = { name: "big.csv", bytes: new TextEncoder().encode(toCsv(headers, rows, { delimiter: ";" })) };
  const clientId = (await createClient(admin, { name: "Big client" })).id;
  const botId = (await createBot(admin, { clientId, name: "Big bot", systemPrompt: "x", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;

  const rssBefore = process.memoryUsage().rss;
  const [first, previewMs] = await measure(() => previewImport(admin, { botId, file: upload }));
  expect(first.counts.inserted).toBe(bigRows);
  const [, applyMs] = await measure(() => applyImport(admin, { botId, importId: first.importId, options: first.options, confirmLargeDelete: false }));
  const rssAfter = process.memoryUsage().rss;
  expect((await getCatalogue(admin, botId))?.rowCount).toBe(bigRows);

  const [second, againPreviewMs] = await measure(() => previewImport(admin, { botId, file: upload }));
  expect(second.counts).toEqual({ inserted: 0, updated: 0, unchanged: bigRows, deleted: 0, ignored: 0 });

  const [exportedLines, exportMs] = await measure(async () => {
    const file = await exportCsv(admin, botId, { delimiter: ";" });
    let lines = 0;
    if (file) for await (const piece of file.chunks) lines += piece.split("\r\n").length - 1;
    return lines;
  });
  expect(exportedLines).toBe(bigRows + 1);

  process.stdout.write(
    `catalogue timing (${bigRows} rows, ${Math.round(upload.bytes.length / 1e6)} MB): ${JSON.stringify({ previewMs, applyMs, againPreviewMs, exportMs, rssGrowthMb: Math.round((rssAfter - rssBefore) / 1e6) })}\n`,
  );
  expect(previewMs + applyMs).toBeLessThan(60_000);
}, 180_000);
