import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { applyImport, getCatalogue, previewImport, search, upsertRow } from "@/cores/catalogue";
import { createClient } from "@/cores/clients";
import { toCsv } from "@/platform/csv";
import { refreshWords } from "@/cores/catalogue/internal/store";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { generateRows, labelledQueries, NOISE_LISTINGS, type BenchRow, type LabelledQuery, type QueryGroup } from "./catalogue-bench/dataset";

// Measures `catalogue.search` on a fictitious catalogue of 10,000 rows × 60 columns, next to another bot with 50,000
// rows in the same tables, with labelled queries in Spanish: recall@8 and @20, how often the answer is empty, latency
// p50/p95 and the size of what the tool hands the model (characters / 4 as tokens). Slow (a minute or two to seed), so
// it only runs when asked:
//
//   CATALOGUE_BENCH=1 pnpm vitest run --project integration tests/integration/catalogue-search-measure.int.test.ts
//
// recall@8 reads the first 8 rows of the page; with 1.0.5 a search gave 8 rows at most, so its recall@20 was bounded by them.
// CATALOGUE_BENCH_OUT=<file> also writes the figures as JSON, to compare two branches.

const admin: Scope = { kind: "admin", userId: randomUUID() };
const agent = { systemPrompt: "You help visitors.", model: "openai/gpt-5.5", fallbackModels: [], zdr: false };
const RUNS = 3;

async function botWith(rows: BenchRow[], headers: string[], perFile: number): Promise<string> {
  const clientId = (await createClient(admin, { name: `Bench ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bench", ...agent })).id;
  for (let at = 0; at < rows.length; at += perFile) {
    const csv = toCsv(headers, rows.slice(at, at + perFile).map((row) => row.cells), { delimiter: ";" });
    const preview = await previewImport(admin, { botId, file: { name: "catalogue.csv", bytes: new TextEncoder().encode(csv) } });
    await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
  }
  return botId;
}

/**
 * One query as the tool sends it, with its default page: the parameters a model would fill (price limits, order), or
 * with CATALOGUE_BENCH_PLAIN=1 the words alone, as the tool of 1.0.5 took them. Returns the references in order and what
 * the model would read (the tool hands it the search's result as it is); a search that fails (its statement timeout,
 * 57014) is what the tool reports as `tool_failed`, and counts as a failure.
 */
async function runQuery(botId: string, query: LabelledQuery): Promise<{ refs: string[]; chars: number; failed: boolean; missingWords: boolean }> {
  const { query: words, ...filters } = process.env.CATALOGUE_BENCH_PLAIN ? { query: query.query } : (query.call ?? { query: query.query });
  try {
    const result = await search(botId, words ?? "", filters);
    return { refs: result.rows.map((row) => row.ref), chars: JSON.stringify(result).length, failed: false, missingWords: result.missingWords !== undefined };
  } catch {
    return { refs: [], chars: JSON.stringify({ error: "tool_failed" }).length, failed: true, missingWords: false };
  }
}

const recall = (refs: readonly string[], relevant: readonly string[], k: number) => {
  if (relevant.length === 0) return 1;
  const wanted = new Set(relevant);
  return refs.slice(0, k).filter((ref) => wanted.has(ref)).length / Math.min(k, relevant.length);
};

const percentile = (values: readonly number[], p: number) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
};

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

describe.skipIf(!process.env.CATALOGUE_BENCH)("catalogue search at scale (CATALOGUE_BENCH=1)", () => {
  beforeAll(() => runMigrations(inject("testDatabaseUrl")));
  afterAll(() => closeDb());

  it("measures recall, empty answers, latency and the size of the tool's answer", { timeout: 60 * 60_000 }, async () => {
    const measured = generateRows({ seed: 11, rows: 10_000, specs: 48, descriptionChars: [300, 2_000] });
    expect(measured.headers).toHaveLength(60);
    const noise = generateRows({ seed: 29, rows: 50_000, specs: 8, descriptionChars: [100, 300] });
    const started = performance.now();
    const botId = await botWith(measured.rows, measured.headers, 2_500);
    const noiseBotId = await botWith(noise.rows, noise.headers, 10_000);
    const seedSeconds = round((performance.now() - started) / 1_000, 1);
    const queries = labelledQueries(measured.rows, 7);

    for (const query of queries) await runQuery(botId, query);
    const results: Array<{ query: LabelledQuery; refs: string[]; chars: number; failed: boolean; missingWords: boolean; timings: number[] }> = [];
    for (const query of queries) {
      const timings: number[] = [];
      let answer = { refs: [] as string[], chars: 0, failed: false, missingWords: false };
      for (let run = 0; run < RUNS; run++) {
        const at = performance.now();
        answer = await runQuery(botId, query);
        timings.push(performance.now() - at);
      }
      results.push({ query, ...answer, timings });
    }

    // The listings on the bot of 50,000 rows: only how long they take.
    const noiseTimings: number[] = [];
    for (const call of NOISE_LISTINGS) {
      for (let run = 0; run <= RUNS; run++) {
        const at = performance.now();
        await runQuery(noiseBotId, { group: "listing", query: "", call, relevant: [] });
        // The first run warms the cache, as for the measured queries.
        if (run > 0) noiseTimings.push(performance.now() - at);
      }
    }

    // Writes. The trigram index of the start of the text that migration 0042 builds without CONCURRENTLY, on these 60,000
    // rows (the same statement): writes to cat_rows wait for it while the server starts.
    const db = getDb();
    await db.execute(sql`drop index cat_rows_search_head_trgm_idx`);
    const at = performance.now();
    await db.execute(sql`create index cat_rows_search_head_trgm_idx on cat_rows using gin ((left(search_text, 300)) gin_trgm_ops)`);
    const headIndexMs = round(performance.now() - at, 0);
    // One row edited, which brings cat_words up to every row of the bot: on the measured bot and on one of 100,000 rows
    // (the 50,000 of the other bot twice, copied in SQL).
    const editOne = async (edited: string, row: BenchRow) => {
      const columns = (await getCatalogue(admin, edited))!.columns;
      const [existing] = await db.execute<{ id: string }>(sql`select id from cat_rows where bot_id = ${edited}::uuid and ref = ${row.ref}`);
      const timings: number[] = [];
      for (let run = 0; run <= RUNS; run++) {
        const values = Object.fromEntries(columns.map((column, index) => [column.key, row.cells[index] ?? ""]));
        values[columns[1]!.key] = `${row.cells[1]} ${run % 2 === 0 ? "editado" : ""}`.trim();
        const editStarted = performance.now();
        await upsertRow(admin, { botId: edited, rowId: existing!.id, values });
        if (run > 0) timings.push(performance.now() - editStarted);
      }
      return round(percentile(timings, 50), 0);
    };
    const big = await botWith(noise.rows.slice(0, 1), noise.headers, 1);
    await db.execute(sql`insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text, price, category_norm)
      select ${big}::uuid, r.ref || '-' || g, r.ref_norm || '-' || g, r.ref_compact || g, r.data, r.content_hash, r.search_text, r.price, r.category_norm
      from cat_rows r, generate_series(1, 2) as g where r.bot_id = ${noiseBotId}::uuid`);
    await db.execute(sql`analyze cat_rows`);
    // And every row's words read again, as an import or a change of columns does (none changes here: only the read).
    const refreshAll = async (refreshed: string) => {
      const timings: number[] = [];
      for (let run = 0; run <= RUNS; run++) {
        const refreshStarted = performance.now();
        await db.transaction((tx) => refreshWords(tx, refreshed));
        if (run > 0) timings.push(performance.now() - refreshStarted);
      }
      return round(percentile(timings, 50), 0);
    };
    const writes = {
      headIndexMs,
      editMs10k: await editOne(botId, measured.rows[0]!),
      editMs100k: await editOne(big, noise.rows[0]!),
      refreshMs10k: await refreshAll(botId),
      refreshMs100k: await refreshAll(big),
    };

    const summarise = (subset: typeof results) => ({
      queries: subset.length,
      recallAt8: round(subset.reduce((sum, entry) => sum + recall(entry.refs, entry.query.relevant, 8), 0) / subset.length),
      recallAt20: round(subset.reduce((sum, entry) => sum + recall(entry.refs, entry.query.relevant, 20), 0) / subset.length),
      emptyRate: round(subset.filter((entry) => entry.refs.length === 0 && !entry.failed).length / subset.length),
      failedRate: round(subset.filter((entry) => entry.failed).length / subset.length),
      p50Ms: round(percentile(subset.flatMap((entry) => entry.timings), 50), 1),
      p95Ms: round(percentile(subset.flatMap((entry) => entry.timings), 95), 1),
      meanTokens: Math.round(subset.reduce((sum, entry) => sum + entry.chars / 4, 0) / subset.length),
      maxTokens: Math.round(Math.max(...subset.map((entry) => entry.chars / 4))),
    });
    const groups = [...new Set(queries.map((query) => query.group))] as QueryGroup[];
    const report = {
      seedSeconds,
      all: summarise(results),
      byGroup: Object.fromEntries(groups.map((group) => [group, summarise(results.filter((entry) => entry.query.group === group))])),
      writes,
      noiseListing: { p50Ms: round(percentile(noiseTimings, 50), 1), p95Ms: round(percentile(noiseTimings, 95), 1), maxMs: round(Math.max(...noiseTimings), 1) },
      misses: results
        .filter((entry) => recall(entry.refs, entry.query.relevant, 20) < 0.5)
        .map((entry) => ({ group: entry.query.group, query: entry.query.query, relevant: entry.query.relevant.length, found: entry.refs.length, failed: entry.failed })),
    };
    const lines = [
      "| group | n | recall@8 | recall@20 | empty | failed | p50 ms | p95 ms | tokens (mean / max) |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...[...groups, "all" as const].map((group) => {
        const row = group === "all" ? report.all : report.byGroup[group];
        return `| ${group} | ${row?.queries} | ${row?.recallAt8} | ${row?.recallAt20} | ${row?.emptyRate} | ${row?.failedRate} | ${row?.p50Ms} | ${row?.p95Ms} | ${row?.meanTokens} / ${row?.maxTokens} |`;
      }),
    ];
    console.warn(`Catalogue search bench (seeded in ${seedSeconds} s)\n${lines.join("\n")}\nMisses (recall@20 < 0.5): ${JSON.stringify(report.misses, null, 1)}`);
    if (process.env.CATALOGUE_BENCH_OUT) await writeFile(process.env.CATALOGUE_BENCH_OUT, JSON.stringify(report, null, 2));
    expect(queries.length).toBeGreaterThanOrEqual(80);
    // A product the shop does not sell: answered with none and the words named, fast (the target of 1.0.7, well under the 3 s).
    const absent = results.filter((entry) => entry.query.group === "absent");
    expect(absent.filter((entry) => entry.failed || entry.refs.length > 0 || !entry.missingWords).map((entry) => entry.query.query)).toEqual([]);
    expect(report.byGroup.absent?.p95Ms).toBeLessThan(300);
    console.warn(`Listings on the bot of 50,000 rows: ${JSON.stringify(report.noiseListing)}`);
  });
});