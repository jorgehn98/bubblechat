import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { toCsv, type CsvSource } from "@/platform/csv";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, type ClientCredential, type Scope } from "@/platform/domain";

import { applyImport, CATALOGUE_LIMITS, getCatalogue, importCsvForIngest, listRows, previewImport, upsertRow } from ".";
import { lockBot, lockWait } from "./internal/store";
import { catImports } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const tag = () => randomUUID().slice(0, 8);

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

async function newBot() {
  const clientId = (await createClient(admin, { name: `Ingest catalogue ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const credential: ClientCredential = { clientId, keyId: randomUUID() };
  return { clientId, botId, credential };
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const csv = (headers: string[], rows: string[][]) => ({ name: "catalogue.csv", bytes: utf8(toCsv(headers, rows, { delimiter: "," })) });

async function seed(botId: string, headers: string[], rows: string[][]) {
  const preview = await previewImport(admin, { botId, file: csv(headers, rows) });
  await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: true });
}

const importsOf = (botId: string) => getDb().select({ id: catImports.id, status: catImports.status }).from(catImports).where(eq(catImports.botId, botId));
const rowByRef = async (botId: string, ref: string) => (await listRows(admin, { botId, search: ref, limit: 10 })).items.find((row) => row.ref === ref);

describe("catalogue.importCsvForIngest", () => {
  it("refuses with stale_import when a panel edit lands while the file is being staged, keeps the edit and removes its staging import", async () => {
    const { botId, credential } = await newBot();
    await seed(botId, ["ref", "nombre", "stock"], [["A-1", "Original", "5"]]);
    const before = await importsOf(botId);
    const row = await rowByRef(botId, "A-1");
    if (!row) throw new Error("row missing");

    const payload = utf8(toCsv(["ref", "stock"], [["A-1", "9"]], { delimiter: "," }));
    const headerEnd = payload.indexOf(0x0a) + 1;
    let opens = 0;
    let arrived: (() => void) | undefined;
    const reached = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let resume: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const source: CsvSource = {
      size: payload.length,
      async *open() {
        opens += 1;
        if (opens % 2 === 1) {
          yield payload;
          return;
        }
        yield payload.subarray(0, headerEnd);
        arrived?.();
        await gate;
        yield payload.subarray(headerEnd);
      },
    };
    const pending = importCsvForIngest(credential, { botId, file: { name: "update.csv", source } });
    await reached;
    // The staging transaction has committed; the file is still arriving. A panel edit commits meanwhile.
    await upsertRow(admin, { botId, rowId: row.id, values: { ref: "A-1", nombre: "Editado", stock: "5" } });
    resume?.();
    const error = await pending.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).code).toBe("stale_import");
    expect((await rowByRef(botId, "A-1"))?.values).toMatchObject({ nombre: "Editado", stock: "5" });
    expect(await importsOf(botId)).toEqual(before);
  });

  it("blocks a line shorter than the header with short_line and does not clear an existing value", async () => {
    const { botId, credential } = await newBot();
    await seed(botId, ["ref", "nombre", "stock"], [["A-1", "Lampara", "5"]]);
    const result = await importCsvForIngest(credential, { botId, file: csv(["ref", "nombre", "stock"], [["A-1", "Otro"]]) });
    expect(result).toEqual({ kind: "blocked", errorCount: 1, errors: [{ line: 2, code: "short_line" }] });
    expect((await rowByRef(botId, "A-1"))?.values).toMatchObject({ nombre: "Lampara", stock: "5" });
    expect(await importsOf(botId)).toEqual([]);
  });

  it("returns all the lines of a repeated reference in import_blocked", async () => {
    const { botId, credential } = await newBot();
    const result = await importCsvForIngest(credential, {
      botId,
      file: csv(["ref", "nombre"], [["A-1", "Uno"], ["A-1", "Dos"], ["A-1", "Tres"]]),
    });
    expect(result).toEqual({
      kind: "blocked",
      errorCount: 1,
      errors: [{ line: 2, code: "duplicate_ref", lines: [2, 3, 4] }],
    });
    expect(await importsOf(botId)).toEqual([]);
  });

  it("treats an empty or blank refColumn as absent when the first import can guess one", async () => {
    const { botId, credential } = await newBot();
    const result = await importCsvForIngest(credential, {
      botId,
      file: csv(["nombre", "ref", "stock"], [["Lampara", "LP-1", "2"]]),
      refColumn: "   ",
    });
    expect(result).toMatchObject({ kind: "applied", counts: { inserted: 1 } });
    expect((await getCatalogue(admin, botId))?.refKey).toBe("ref");
    expect((await rowByRef(botId, "LP-1"))?.values).toMatchObject({ nombre: "Lampara", stock: "2" });
  });

  it("answers catalogue_busy without leaving an import when the bot's lock is held", async () => {
    const { botId, credential } = await newBot();
    const waited = lockWait.ms;
    lockWait.ms = 100;
    try {
      await getDb().transaction(async (tx) => {
        await lockBot(tx, botId);
        const error = await importCsvForIngest(credential, { botId, file: csv(["ref", "nombre"], [["A-1", "Uno"]]) }).catch(
          (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).code).toBe("catalogue_busy");
      });
    } finally {
      lockWait.ms = waited;
    }
    expect(await importsOf(botId)).toEqual([]);
  });

  it("answers catalogue_too_large, leaves the rows untouched and removes its import", async () => {
    const { botId, credential } = await newBot();
    await seed(botId, ["ref", "nombre"], [["A-1", "Uno"]]);
    const limit = CATALOGUE_LIMITS.maxDataBytes;
    (CATALOGUE_LIMITS as { maxDataBytes: number }).maxDataBytes = 1;
    try {
      const error = await importCsvForIngest(credential, { botId, file: csv(["ref", "nombre"], [["B-2", "Dos"]]) }).catch(
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).code).toBe("catalogue_too_large");
    } finally {
      (CATALOGUE_LIMITS as { maxDataBytes: number }).maxDataBytes = limit;
    }
    expect((await listRows(admin, { botId, limit: 10 })).items.map((row) => row.ref)).toEqual(["A-1"]);
    expect(await importsOf(botId)).toEqual([]);
  });
});
