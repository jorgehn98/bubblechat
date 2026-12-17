import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { CATALOGUE_LIMITS, getCatalogue, listRows } from "@/cores/catalogue";
import { createClient } from "@/cores/clients";
import { createIngestKey, revokeIngestKey } from "@/cores/ingest";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { uploadSlots } from "../../_lib/upload";
import { uploadSlots as panelUploadSlots } from "@/app/(panel)/api/_slots";
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "./route";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const ENDPOINT = "http://localhost:3000/api/ingest/catalogue";
const tag = () => randomUUID().slice(0, 8);
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

async function newKey() {
  const clientId = (await createClient(admin, { name: `Ingest catalogue ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const { key } = await createIngestKey(admin, clientId);
  const [endpoint] = await rows<{ id: string }>(sql`select id from ing_endpoints where client_id = ${clientId}`);
  return { clientId, botId, key, keyId: endpoint!.id };
}

const csv = (text: string, name = "catalogue.csv") => new File([text], name, { type: "text/csv" });

async function send(
  fields: Record<string, string>,
  file: File | null,
  options: { key?: string; headers?: Record<string, string | null> } = {},
): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  if (file) form.append("file", file);
  const encoded = new Response(form);
  const body = await encoded.arrayBuffer();
  const headers: Record<string, string> = {
    "content-type": encoded.headers.get("content-type") ?? "",
    "content-length": String(body.byteLength),
  };
  if (options.key !== undefined) headers.authorization = `Bearer ${options.key}`;
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === null) delete headers[name];
    else headers[name] = value;
  }
  return POST(new Request(ENDPOINT, { method: "POST", headers, body }));
}

describe("POST /api/ingest/catalogue", () => {
  it("imports a full CSV, then a partial CSV updates only its columns and keeps rows and columns", async () => {
    const { botId, key, keyId, clientId } = await newKey();
    const first = await send({ botId }, csv("ref,nombre,categoria,stock,precio\nA-1,Lampara,Iluminacion,10,12.50\nA-2,Mesa,Salon,5,99.90\n"), { key });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as Record<string, number>;
    expect(firstBody).toMatchObject({ inserted: 2, updated: 0, unchanged: 0, deleted: 0, ignored: 0 });
    expect(firstBody.durationMs).toEqual(expect.any(Number));
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(first.headers.get("access-control-allow-origin")).toBeNull();

    const second = await send({ botId }, csv("ref,stock,precio\nA-1,7,11.00\n"), { key });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ inserted: 0, updated: 1, unchanged: 0, deleted: 0, ignored: 0 });

    const page = await listRows(admin, { botId, limit: 10 });
    expect(page.total).toBe(2);
    expect(page.items.find((row) => row.ref === "A-1")?.values).toEqual({
      ref: "A-1",
      nombre: "Lampara",
      categoria: "Iluminacion",
      stock: "7",
      precio: "11.00",
    });
    expect(page.items.find((row) => row.ref === "A-2")?.values).toEqual({
      ref: "A-2",
      nombre: "Mesa",
      categoria: "Salon",
      stock: "5",
      precio: "99.90",
    });

    // A new column is appended and existing values are kept.
    const third = await send({ botId }, csv("ref,proveedor\nA-1,ACME\n"), { key });
    expect(third.status).toBe(200);
    expect((await getCatalogue(admin, botId))?.columns.map((column) => column.key)).toEqual([
      "ref",
      "nombre",
      "categoria",
      "stock",
      "precio",
      "proveedor",
    ]);
    expect((await listRows(admin, { botId, limit: 10 })).items.find((row) => row.ref === "A-1")?.values).toMatchObject({
      nombre: "Lampara",
      proveedor: "ACME",
    });

    const [entry] = await rows<{ actor_type: string; actor_id: string; action: string; fields: string[] }>(
      sql`select actor_type, actor_id, action, fields from plt_audit_log where subject_type = 'catalogue' and subject_id = ${botId} order by id limit 1`,
    );
    expect(entry).toEqual({ actor_type: "system", actor_id: keyId, action: "catalogue.import_apply", fields: ["rows", "columns"] });
    const events = (await listEvents({ code: "catalogue.import_applied", clientId, limit: 10 })).items;
    expect(events).toContainEqual(
      expect.objectContaining({
        level: "info",
        clientId,
        subjectType: "bot",
        subjectId: botId,
        data: expect.objectContaining({ inserted: 2, updated: 0, unchanged: 0, deleted: 0, ignored: 0 }),
      }),
    );
    expect(JSON.stringify(events)).not.toContain("Lampara");
  });

  it("accepts refColumn on the first import and rejects changing or invalidating it later", async () => {
    const { botId, key } = await newKey();
    const invalid = await send({ botId, refColumn: "nope" }, csv("nombre,codigo,stock\nLampara,LP-1,4\n"), { key });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_body", fields: { refColumn: "invalid" } });

    const first = await send({ botId, refColumn: "codigo" }, csv("nombre,codigo,stock\nLampara,LP-1,4\n"), { key });
    expect(first.status).toBe(200);
    expect((await getCatalogue(admin, botId))?.refKey).toBe("codigo");
    const locked = await send({ botId, refColumn: "nombre" }, csv("nombre,codigo,stock\nMesa,ME-1,2\n"), { key });
    expect(locked.status).toBe(400);
    expect(await locked.json()).toEqual({ error: "invalid_body", fields: { refColumn: "locked" } });
  });

  it("answers import_blocked with only line and code, changes nothing and removes its own import", async () => {
    const { botId, key } = await newKey();
    await send({ botId }, csv("ref,nombre\nZ-1,Base\n"), { key });
    const before = await listRows(admin, { botId, limit: 10 });
    const blocked = await send({ botId }, csv("ref,nombre\nA-1,Uno\nA-1,Dos\n"), { key });
    expect(blocked.status).toBe(422);
    const body = await blocked.json();
    expect(body).toEqual({ error: "import_blocked", errorCount: 1, errors: [{ line: 2, code: "duplicate_ref", lines: [2, 3] }] });
    expect(JSON.stringify(body)).not.toContain("Uno");
    expect(JSON.stringify(body)).not.toContain("Dos");
    expect(await listRows(admin, { botId, limit: 10 })).toEqual(before);
    expect(await rows(sql`select 1 from cat_imports where bot_id = ${botId}`)).toHaveLength(0);
  });

  it("maps bad files, missing reference columns and bots of other clients to their codes", async () => {
    const { botId, key } = await newKey();
    const badHeader = await send({ botId }, csv("ref,ref\nA,B\n"), { key });
    expect(badHeader.status).toBe(422);
    expect(await badHeader.json()).toEqual({ error: "bad_header", line: 1 });
    const empty = await send({ botId }, csv(""), { key });
    expect(empty.status).toBe(422);
    expect(await empty.json()).toEqual({ error: "empty_file" });

    await send({ botId }, csv("ref,nombre\nA-1,Uno\n"), { key });
    const missing = await send({ botId }, csv("nombre,stock\nOtro,2\n"), { key });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: "missing_ref_column" });

    const other = await newKey();
    const foreign = await send({ botId: other.botId }, csv("ref,nombre\nB-1,Otro\n"), { key });
    expect(foreign.status).toBe(422);
    expect(await foreign.json()).toEqual({ error: "bot_not_found" });
  });

  it("checks the key before reading the body and answers the same 401 to missing, malformed, revoked and archived keys", async () => {
    const { clientId, botId, key } = await newKey();
    for (const options of [{}, { key: "nope" }, { key: `bcing_${"A".repeat(43)}` }]) {
      const response = await send({ botId }, csv("ref\nA\n"), options);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    await revokeIngestKey(admin, clientId);
    expect((await send({ botId }, csv("ref\nA\n"), { key })).status).toBe(401);

    let read = false;
    const fake = {
      headers: new Headers({ "content-type": "multipart/form-data; boundary=x", "content-length": "999999999", authorization: `Bearer ${key}` }),
      get body() {
        read = true;
        return null;
      },
    } as unknown as Request;
    const unauth = await POST(fake);
    expect(unauth.status).toBe(401);
    expect(read).toBe(false);
  });

  it("refuses a declared body over its cap with 413 without reading it", async () => {
    const { botId, key } = await newKey();
    const declared = await send({ botId }, csv("ref\nA\n"), {
      key,
      headers: { "content-length": String(20 * 1024 * 1024 + 64 * 1024 + 1) },
    });
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({ error: "too_large" });
  });

  it("shares the catalogue upload slots with the panel and answers catalogue_busy when they are full", async () => {
    expect(panelUploadSlots).toBe(uploadSlots);
    const { botId, key, keyId } = await newKey();
    const held = uploadSlots.tryAcquire(`ingest:${keyId}`);
    expect(held).not.toBeNull();
    try {
      const refused = await send({ botId }, csv("ref\nA\n"), { key });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "catalogue_busy" });
    } finally {
      held?.();
    }
    expect((await send({ botId }, csv("ref\nA\n"), { key })).status).toBe(200);
  });

  it("blocks short lines and leaves existing values untouched, removing its import", async () => {
    const { botId, key } = await newKey();
    expect((await send({ botId }, csv("ref,nombre,stock\nA-1,Lampara,5\n"), { key })).status).toBe(200);
    const blocked = await send({ botId }, csv("ref,nombre,stock\nA-1,Otro\n"), { key });
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toEqual({
      error: "import_blocked",
      errorCount: 1,
      errors: [{ line: 2, code: "short_line" }],
    });
    expect((await listRows(admin, { botId, limit: 10 })).items[0]?.values).toMatchObject({ nombre: "Lampara", stock: "5" });
    expect(await rows(sql`select 1 from cat_imports where bot_id = ${botId}`)).toHaveLength(0);
  });

  it("answers catalogue_too_large from the apply, keeps the rows and removes its import", async () => {
    const { botId, key } = await newKey();
    expect((await send({ botId }, csv("ref,nombre\nA-1,Uno\n"), { key })).status).toBe(200);
    const limit = CATALOGUE_LIMITS.maxDataBytes;
    (CATALOGUE_LIMITS as { maxDataBytes: number }).maxDataBytes = 1;
    try {
      const refused = await send({ botId }, csv("ref,nombre\nB-2,Dos\n"), { key });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toEqual({ error: "catalogue_too_large" });
    } finally {
      (CATALOGUE_LIMITS as { maxDataBytes: number }).maxDataBytes = limit;
    }
    expect((await listRows(admin, { botId, limit: 10 })).items.map((row) => row.ref)).toEqual(["A-1"]);
    expect(await rows(sql`select 1 from cat_imports where bot_id = ${botId}`)).toHaveLength(0);
  });

  it("maps multipart shape errors to invalid_body with field codes", async () => {
    const { botId, key } = await newKey();
    const noFile = await send({ botId }, null, { key });
    expect(noFile.status).toBe(400);
    expect(await noFile.json()).toEqual({ error: "invalid_body", fields: { file: "required" } });
    const noBot = await send({}, csv("ref\nA\n"), { key });
    expect(noBot.status).toBe(400);
    expect(await noBot.json()).toEqual({ error: "invalid_body", fields: { botId: "required" } });
    const unknown = await send({ botId, nope: "1" }, csv("ref\nA\n"), { key });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "invalid_body", fields: { nope: "unknown" } });
    const badBot = await send({ botId: "nope" }, csv("ref\nA\n"), { key });
    expect(badBot.status).toBe(400);
    expect(await badBot.json()).toEqual({ error: "invalid_body", fields: { botId: "invalid" } });
    const jsonType = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(jsonType.status).toBe(400);
    expect(await jsonType.json()).toEqual({ error: "invalid_body", fields: { input: "invalid" } });
    const badMultipart = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "multipart/form-data; boundary=x" },
        body: "not a form",
      }),
    );
    expect(badMultipart.status).toBe(400);
    expect(await badMultipart.json()).toEqual({ error: "invalid_body", fields: { input: "invalid" } });
  });

  it("rechecks the key after reading the body and answers 401 if it was revoked meanwhile", async () => {
    const { clientId, botId, key } = await newKey();
    const form = new FormData();
    form.append("botId", botId);
    form.append("file", csv("ref,nombre\nA-1,Uno\n"));
    const encoded = new Response(form);
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    let revoked = false;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (revoked) return;
        revoked = true;
        await revokeIngestKey(admin, clientId);
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": encoded.headers.get("content-type") ?? "" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(0);
  });

  it("cancels a streamed multipart body over 20 MiB + 64 KiB without Content-Length and frees its slot", async () => {
    const { botId, key, keyId } = await newKey();
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024).fill(0x61);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 25) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "multipart/form-data; boundary=x" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large" });
    expect(cancelled).toBe(true);
    const place = uploadSlots.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(0);
  });

  it("answers 409 catalogue_busy when the command's bot lock is held, and leaves no import or slot held", async () => {
    const { botId, key, keyId } = await newKey();
    await getDb().transaction(async (tx) => {
      // The same advisory lock the catalogue takes for a bot (CAT-D5), held while the API request arrives.
      await tx.execute(sql`select pg_advisory_xact_lock(24001, hashtext(lower(${botId})))`);
      const refused = await send({ botId }, csv("ref,nombre\nA-1,Uno\n"), { key });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "catalogue_busy" });
    });
    expect(await rows(sql`select 1 from cat_imports where bot_id = ${botId}`)).toHaveLength(0);
    const place = uploadSlots.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
  }, 15_000);

  it("answers 413 to a 16-digit declared Content-Length before reserving a slot or reading the body", async () => {
    const { key, keyId } = await newKey();
    let read = false;
    const fake = {
      headers: new Headers({ authorization: `Bearer ${key}`, "content-type": "multipart/form-data; boundary=x", "content-length": "9999999999999999" }),
      get body() {
        read = true;
        return null;
      },
    } as unknown as Request;
    const response = await POST(fake);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large" });
    expect(read).toBe(false);
    const place = uploadSlots.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
  });

  it("answers 405 with Allow: POST to other methods, uncached and without CORS", async () => {
    for (const handler of [GET, DELETE, PUT, PATCH, HEAD, OPTIONS]) {
      const response = handler();
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(await response.json()).toEqual({ error: "method_not_allowed" });
    }
  });
});
