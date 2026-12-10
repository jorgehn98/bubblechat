import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getCatalogue, getImport, listRows, previewImport, upsertRow } from "@/cores/catalogue";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { importCsv, seedBot } from "../_seed.int";
import { applyImportAction, retryImportAction, reviewImportAction } from "./actions";

// Needs the real catalogue core: the actions only need who is asking and a way to leave the page.
const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("../../../_auth/access", () => ({ requireScope: async () => ({ scope: admin }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const form = (entries: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const redirectOf = async (run: Promise<unknown>): Promise<string> => {
  const error = await run.catch((e: Error) => e);
  if (!(error instanceof Error)) throw new Error("expected a redirect");
  return error.message.replace("redirect:", "");
};
const csv = (rows: string[]) => new TextEncoder().encode(`referencia,nombre\n${rows.join("\n")}\n`);
const prepare = async (botId: string, rows: string[]) =>
  (await previewImport(admin, { botId, file: { name: "n.csv", bytes: csv(rows) } })).importId;
const here = (botId: string, importId: string) => `/knowledge/catalogue/import?bot=${botId}&import=${importId}`;
const options = (over: Array<[string, string]> = []): Array<[string, string]> => [["refColumn", "referencia"], ...over];

describe("applyImportAction", () => {
  it("applies the preview with the options it was computed with and goes to its result", async () => {
    const { botId } = await seedBot(admin);
    const importId = await prepare(botId, ["A-1,Uno", "B-2,Dos"]);
    expect(await redirectOf(applyImportAction(botId, importId, form(options())))).toBe(here(botId, importId));
    expect((await getImport(admin, { botId, importId }))?.status).toBe("applied");
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(2);
  });

  it("refuses options that are not the ones previewed, and applies nothing", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nA-1,Uno\nB-2,Dos\n");
    const importId = await prepare(botId, ["A-1,Uno"]);
    // The preview was computed without deleting; the form claims it was.
    expect(await redirectOf(applyImportAction(botId, importId, form(options([["deleteAbsent", "on"]]))))).toBe(here(botId, importId));
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(2);
    expect((await getImport(admin, { botId, importId }))?.status).toBe("prepared");
  });

  it("asks for the confirmation above 30 % of deletions and applies nothing without it", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nA-1,a\nB-2,b\nC-3,c\nD-4,d\n");
    const importId = await prepare(botId, ["A-1,a"]);
    await redirectOf(reviewImportAction(botId, importId, form(options([["deleteAbsent", "on"]]))));
    const refused = await redirectOf(applyImportAction(botId, importId, form(options([["deleteAbsent", "on"]]))));
    expect(refused).toBe(`${here(botId, importId)}&problem=confirm_delete`);
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(4);
    await redirectOf(applyImportAction(botId, importId, form(options([["deleteAbsent", "on"], ["confirmDelete", "on"]]))));
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(1);
  });

  it("goes back quietly when the catalogue changed since the preview, for the page to say so", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nB-2,Dos\n");
    const importId = await prepare(botId, ["A-1,Uno"]);
    // An edit moves the catalogue's version; another preview would replace the prepared import instead.
    await upsertRow(admin, { botId, values: { referencia: "Z-9", nombre: "Otro" } });
    expect(await redirectOf(applyImportAction(botId, importId, form(options())))).toBe(here(botId, importId));
    expect((await getImport(admin, { botId, importId }))?.stale).toBe("changed");
  });
});

describe("reviewImportAction and retryImportAction", () => {
  it("recomputes the preview with the new options and stays on it", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nA-1,Uno\nB-2,Dos\n");
    const importId = await prepare(botId, ["A-1,Uno"]);
    expect(await redirectOf(reviewImportAction(botId, importId, form(options([["deleteAbsent", "on"]]))))).toBe(here(botId, importId));
    expect((await getImport(admin, { botId, importId }))?.counts.deleted).toBe(1);
  });

  it("retries a stale preview with the options it already had", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nA-1,Uno\nB-2,Dos\n");
    const importId = await prepare(botId, ["A-1,Uno"]);
    await redirectOf(reviewImportAction(botId, importId, form(options([["deleteAbsent", "on"]]))));
    await upsertRow(admin, { botId, values: { referencia: "Z-9", nombre: "Otro" } });
    expect((await getImport(admin, { botId, importId }))?.stale).toBe("changed");
    expect(await redirectOf(retryImportAction(botId, importId, new FormData()))).toBe(here(botId, importId));
    const retried = await getImport(admin, { botId, importId });
    expect(retried?.stale).toBeNull();
    expect(retried?.options.deleteMissingRows).toBe(true);
    expect((await getCatalogue(admin, botId))?.rowCount).toBe(3);
  });

  it("says a reference column that is not in the file is not valid", async () => {
    const { botId } = await seedBot(admin);
    const importId = await prepare(botId, ["A-1,Uno"]);
    expect(await redirectOf(reviewImportAction(botId, importId, form([["refColumn", "nope"]])))).toBe(`${here(botId, importId)}&problem=ref_column_invalid`);
  });

  it("goes back to the preview with a problem, not an exception, when the file no longer fits the catalogue", async () => {
    const { botId } = await seedBot(admin);
    // Prepared on an empty catalogue, with "sku" as its reference column.
    const importId = (await previewImport(admin, { botId, file: { name: "n.csv", bytes: new TextEncoder().encode("sku,nombre\nA-1,Uno\n") } })).importId;
    // Meanwhile the catalogue got rows under another reference column (written straight to the tables:
    // the core only lets one prepared import exist, and a second preview would replace this one).
    await getDb().execute(sql`update cat_catalogues set columns = '[{"key":"referencia","label":"referencia","agentVisible":true,"searchable":true}]'::jsonb, ref_key = 'referencia', version = version + 1 where bot_id = ${botId}::uuid`);
    await getDb().execute(sql`insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text) values (${botId}::uuid, 'Z-9', 'z-9', 'z9', '{"referencia":"Z-9"}'::jsonb, 'h', 'z-9')`);
    const problem = `${here(botId, importId)}&problem=missing_ref_column`;
    expect(await redirectOf(reviewImportAction(botId, importId, form([["refColumn", "referencia"]])))).toBe(problem);
    // A retry reuses the options it was prepared with, whose reference column is now the wrong one.
    expect(await redirectOf(retryImportAction(botId, importId, new FormData()))).toBe(`${here(botId, importId)}&problem=ref_column_invalid`);
  });

  it("goes back quietly when the import is gone", async () => {
    const { botId } = await seedBot(admin);
    const gone = randomUUID();
    expect(await redirectOf(retryImportAction(botId, gone, new FormData()))).toBe(here(botId, gone));
  });
});
