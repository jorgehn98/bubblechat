// The child of scripts/measure-catalogue-import.mjs: runs the catalogue import end to end (preview, apply, a
// second preview, a changed file and the export) on a CSV file and prints, per phase, the time and the
// peak resident memory of this process (VmHWM, reset at the start of each phase).
import { readFile, writeFile } from "node:fs/promises";

import { applyImport, exportCsv, getCatalogue, previewImport } from "@/cores/catalogue";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, runMigrations } from "@/platform/db";

const log = (text: string) => process.stdout.write(`${text}\n`);

const [, , path, changedPath, rows] = process.argv as [string, string, string, string, string];
const admin = { kind: "admin", userId: crypto.randomUUID() } as const;

async function peakMb(): Promise<number> {
  const status = await readFile("/proc/self/status", "utf8");
  return Math.round(Number(/VmHWM:\s+(\d+) kB/.exec(status)?.[1] ?? 0) / 1024);
}

/** Forgets the peak reached so far: Linux resets VmHWM when 5 is written to clear_refs. */
const resetPeak = () => writeFile("/proc/self/clear_refs", "5");

async function phase<T>(label: string, run: () => Promise<T>): Promise<T> {
  globalThis.gc?.();
  await resetPeak();
  const started = performance.now();
  const value = await run();
  log(JSON.stringify({ phase: label, ms: Math.round(performance.now() - started), peakRssMb: await peakMb() }));
  return value;
}

/** A File as the route's formData() hands it: its bytes are in memory, and the core reads its stream. */
async function upload(file: string) {
  const bytes = await readFile(file);
  const blob = new File([bytes], "catalogue.csv");
  return { name: blob.name, source: { size: blob.size, open: () => blob.stream() } };
}

await runMigrations(process.env.DATABASE_URL as string);
const clientId = (await createClient(admin, { name: "Bench client" })).id;
const botId = (await createBot(admin, { clientId, name: "Bench bot", systemPrompt: "x", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;
const apply = (importId: string, options: Parameters<typeof applyImport>[1]["options"]) => applyImport(admin, { botId, importId, options, confirmLargeDelete: true });

log(JSON.stringify({ phase: "start", rows: Number(rows), peakRssMb: await peakMb() }));
const first = await phase("preview", async () => previewImport(admin, { botId, file: await upload(path) }));
if (first.counts.inserted !== Number(rows)) throw new Error(`inserted ${first.counts.inserted}`);
await phase("apply", () => apply(first.importId, first.options));
const same = await phase("preview-same", async () => previewImport(admin, { botId, file: await upload(path) }));
if (same.counts.unchanged !== Number(rows)) throw new Error(`unchanged ${same.counts.unchanged}`);
const changed = await phase("preview-changed", async () => previewImport(admin, { botId, file: await upload(changedPath) }));
if (changed.counts.updated !== Number(rows)) throw new Error(`updated ${changed.counts.updated}`);
await phase("apply-changed", () => apply(changed.importId, changed.options));
await phase("export", async () => {
  const file = await exportCsv(admin, botId, { delimiter: ";" });
  let bytes = 0;
  if (file) for await (const piece of file.chunks) bytes += piece.length;
  return bytes;
});
if ((await getCatalogue(admin, botId))?.rowCount !== Number(rows)) throw new Error("row count");
await closeDb();
