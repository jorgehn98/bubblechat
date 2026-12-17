import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { createIngestKey, revokeIngestKey } from "@/cores/ingest";
import { addFile, extractQueued } from "@/cores/knowledge";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type * as Jobs from "@/platform/jobs";

import { readTurns, userUploads } from "../../_lib/upload";
import { userUploads as panelUserUploads, readTurns as panelReadTurns } from "@/app/(panel)/api/knowledge/documents/_intake";
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "./route";

const hoisted = vi.hoisted(() => ({ sent: [] as { name: string; data: unknown }[] }));

// The queue is not running in tests: the job is only recorded.
vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async (name: string, data: unknown) => {
    hoisted.sent.push({ name, data });
    return "job";
  },
}));

// A short deadline so a stalled body is cut in a moment.
vi.mock("@/app/api/_lib/upload", async (original) => ({ ...(await original<object>()), BODY_DEADLINE_MS: 150 }));

const admin: Scope = { kind: "admin", userId: randomUUID() };
const ENDPOINT = "http://localhost:3000/api/ingest/documents";
const tag = () => randomUUID().slice(0, 8);
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];
const pdfBytes = new Uint8Array(readFileSync(fileURLToPath(new URL("../../../../cores/knowledge/fixtures/normal.pdf", import.meta.url))));
const GUIDE = "# Returns\n\nReturns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt for the refund.\n";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  hoisted.sent.length = 0;
});

async function newKey() {
  const clientId = (await createClient(admin, { name: `Ingest docs ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const { key } = await createIngestKey(admin, clientId);
  const [endpoint] = await rows<{ id: string }>(sql`select id from ing_endpoints where client_id = ${clientId}`);
  return { clientId, botId, key, keyId: endpoint!.id };
}

function sendJson(body: unknown, options: { key?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json", ...options.headers };
  if (options.key !== undefined) headers.authorization = `Bearer ${options.key}`;
  return POST(new Request(ENDPOINT, { method: "POST", headers, body: options.raw ?? JSON.stringify(body) }));
}

async function sendMultipart(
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

const markdown = (text = GUIDE, name = "guide.md") => new File([text], name, { type: "text/markdown" });
const pdf = (name = "manual.pdf") => new File([pdfBytes], name, { type: "application/pdf" });

const docsOf = (botId: string) =>
  rows<{ id: string; name: string; type: string; status: string; text: string; created_by: string | null; created_by_key: string | null }>(
    sql`select id, name, type, status, text, created_by, created_by_key from kno_documents where bot_id = ${botId} order by created_at, id`,
  );

describe("POST /api/ingest/documents", () => {
  it("accepts pasted text, stores the key as author and the system actor in the audit in Id-only form", async () => {
    const { botId, key, keyId } = await newKey();
    const response = await sendJson({ botId, name: "FAQ", text: "We open from Monday to Friday, from nine to six." }, { key });
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    const { id } = (await response.json()) as { id: string };
    const [doc] = await docsOf(botId);
    expect(doc).toMatchObject({ id, name: "FAQ", type: "text", status: "processing", created_by: null, created_by_key: keyId });
    expect(hoisted.sent).toEqual([{ name: "knowledge.ingest", data: { documentId: id } }]);
    const [entry] = await rows<{ actor_type: string; actor_id: string; action: string; fields: string[] }>(
      sql`select actor_type, actor_id, action, fields from plt_audit_log where subject_type = 'knowledge_document' and subject_id = ${id}`,
    );
    expect(entry).toEqual({ actor_type: "system", actor_id: keyId, action: "knowledge.add_document", fields: ["name", "type", "text"] });
  });

  it("accepts a multipart file with an optional name override and queues its extraction", async () => {
    const { botId, key, keyId } = await newKey();
    const response = await sendMultipart({ botId, name: "Manual de uso" }, pdf(), { key });
    expect(response.status).toBe(202);
    const { id } = (await response.json()) as { id: string };
    const [doc] = await docsOf(botId);
    expect(doc).toMatchObject({ id, name: "Manual de uso", type: "pdf", status: "queued", created_by: null, created_by_key: keyId });
    expect(hoisted.sent).toEqual([{ name: "knowledge.extract", data: { documentId: id } }]);
  });

  it("replaces a document with the same name, keeping only the newest version", async () => {
    const { botId, key } = await newKey();
    expect((await sendJson({ botId, name: "FAQ", text: "First version of the answer." }, { key })).status).toBe(202);
    expect((await sendJson({ botId, name: "faq", text: "Second version of the answer." }, { key })).status).toBe(202);
    const docs = await docsOf(botId);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.text).toContain("Second version");
  });

  it("refuses a bot of another client or unknown as bot_not_found, and a malformed one as invalid_body", async () => {
    const { botId, key } = await newKey();
    const other = await newKey();
    expect(await sendJson({ botId: other.botId, name: "FAQ", text: "Secret" }, { key })).toMatchObject({ status: 422 });
    expect(await (await sendJson({ botId: other.botId, name: "FAQ", text: "Secret" }, { key })).json()).toEqual({ error: "bot_not_found" });
    expect((await sendJson({ botId: randomUUID(), name: "FAQ", text: "x" }, { key })).status).toBe(422);
    const malformed = await sendJson({ botId: "nope", name: "FAQ", text: "x" }, { key });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_body", fields: { botId: "invalid" } });
    expect(await docsOf(botId)).toEqual([]);
    expect(hoisted.sent).toEqual([]);
  });

  it("checks the key before reading the body and answers the same 401 to missing, malformed, revoked and archived keys", async () => {
    const { clientId, botId, key } = await newKey();
    const body = { botId, name: "FAQ", text: "x" };
    for (const options of [{}, { key: "nope" }, { key: `bcing_${"A".repeat(43)}` }]) {
      const response = await sendJson(body, options);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    await revokeIngestKey(admin, clientId);
    expect((await sendJson(body, { key })).status).toBe(401);

    // An unauthenticated request with a declared huge body gets 401, not 413, and its body is never touched.
    let read = false;
    const fake = {
      headers: new Headers({ "content-type": "application/json", "content-length": "999999999" }),
      get body() {
        read = true;
        return null;
      },
    } as unknown as Request;
    const unauth = await POST(fake);
    expect(unauth.status).toBe(401);
    expect(read).toBe(false);
  });

  it("refuses declared and streamed bodies over their caps with 413", async () => {
    const { botId, key } = await newKey();
    const declared = await sendJson({ botId, name: "FAQ", text: "x" }, { key, headers: { "content-length": String(2 * 1024 * 1024 + 1) } });
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({ error: "too_large" });
    const text = "a".repeat(200_001);
    const streamed = await sendJson({ botId, name: "FAQ", text }, { key });
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual({ error: "too_large" });
  });

  it("cuts a body that never ends with 408 and frees its slot and turn", async () => {
    const { botId, key, keyId } = await newKey();
    const never = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('--x\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\n\r\nabc'));
      },
    });
    const started = Date.now();
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "multipart/form-data; boundary=x", "content-length": "5000000" },
        body: never,
        duplex: "half",
      } as RequestInit),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(response.status).toBe(408);
    expect(await response.json()).toEqual({ error: "timeout" });
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
    expect(await docsOf(botId)).toEqual([]);
  });

  it("shares the reception slots of the panel and gives a key one upload at a time", async () => {
    expect(panelUserUploads).toBe(userUploads);
    expect(panelReadTurns).toBe(readTurns);
    const { botId, key, keyId } = await newKey();
    const held = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(held).not.toBeNull();
    try {
      const refused = await sendMultipart({ botId }, markdown(), { key });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "extraction_busy" });
      // Another key is not blocked by this key's upload.
      expect((await sendMultipart({ botId }, markdown(), { key: (await newKey()).key })).status).toBe(422);
    } finally {
      held?.();
    }
    expect((await sendMultipart({ botId }, markdown(), { key })).status).toBe(202);
  });

  it("maps shape errors of JSON and multipart to invalid_body with field codes", async () => {
    const { botId, key } = await newKey();
    expect(await (await sendJson({ botId, name: "FAQ", text: "x" }, { key, raw: "{not json" })).json()).toEqual({
      error: "invalid_body",
      fields: { input: "invalid" },
    });
    expect(await (await sendJson({ botId, name: "FAQ", text: 4, extra: "x" }, { key })).json()).toEqual({
      error: "invalid_body",
      fields: { extra: "unknown", text: "invalid" },
    });
    expect(await (await sendJson({ name: "FAQ" }, { key })).json()).toEqual({
      error: "invalid_body",
      fields: { botId: "required", text: "required" },
    });
    const noFile = await sendMultipart({ botId }, null, { key });
    expect(noFile.status).toBe(400);
    expect(await noFile.json()).toEqual({ error: "invalid_body", fields: { file: "required" } });
    const unknown = await sendMultipart({ botId, nope: "1" }, markdown(), { key });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "invalid_body", fields: { nope: "unknown" } });
    const textType = await POST(
      new Request(ENDPOINT, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "text/plain" }, body: "x" }),
    );
    expect(textType.status).toBe(400);
    expect(await textType.json()).toEqual({ error: "invalid_body", fields: { input: "invalid" } });
    const badName = await sendJson({ botId, name: "", text: "x" }, { key });
    expect(badName.status).toBe(400);
    expect(await badName.json()).toEqual({ error: "invalid_body", fields: { name: "required" } });
  });

  it("maps synchronous document errors, including too_many_queued per key independently of panel users", async () => {
    const { botId, key, keyId } = await newKey();
    const unsupported = await sendMultipart({ botId }, new File(["x"], "notes.exe"), { key });
    expect(unsupported.status).toBe(422);
    expect(await unsupported.json()).toEqual({ error: "unsupported_type" });
    const noText = await sendMultipart({ botId }, markdown(" \n\n "), { key });
    expect(noText.status).toBe(422);
    expect(await noText.json()).toEqual({ error: "no_text" });

    // A panel user's queued file does not count for the key's 20; the 21st queued PDF of the key is refused.
    await addFile(admin, { botId, file: { name: "panel-manual.pdf", bytes: pdfBytes } });
    for (let i = 0; i < 20; i++) {
      const response = await sendMultipart({ botId }, pdf(`ingest-${i}.pdf`), { key });
      expect(response.status).toBe(202);
    }
    const refused = await sendMultipart({ botId }, pdf("ingest-21.pdf"), { key });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "too_many_queued" });
    const queued = await rows<{ panel: number; key: number }>(sql`
      select count(*) filter (where created_by is not null)::int as panel,
             count(*) filter (where created_by_key = ${keyId})::int as key
      from kno_documents where bot_id = ${botId} and status = 'queued'`);
    expect(queued).toEqual([{ panel: 1, key: 20 }]);
  });

  it("extracts a queued PDF using its stored type even when the visible name has no extension or another one", async () => {
    const { botId, key } = await newKey();
    const noExtension = await sendMultipart({ botId, name: "Manual de uso" }, pdf(), { key });
    expect(noExtension.status).toBe(202);
    const { id: firstId } = (await noExtension.json()) as { id: string };
    await extractQueued({ documentId: firstId });
    const first = (await docsOf(botId)).find((doc) => doc.id === firstId);
    expect(first).toMatchObject({ status: "processing", type: "pdf", name: "Manual de uso" });
    expect(first?.text.length).toBeGreaterThan(100);

    const otherExtension = await sendMultipart({ botId, name: "Manual.txt" }, pdf("manual.pdf"), { key });
    expect(otherExtension.status).toBe(202);
    const { id: secondId } = (await otherExtension.json()) as { id: string };
    await extractQueued({ documentId: secondId });
    const second = (await docsOf(botId)).find((doc) => doc.id === secondId);
    expect(second).toMatchObject({ status: "processing", type: "pdf", name: "Manual.txt" });
    expect(second?.text.length).toBeGreaterThan(100);
  });

  it("takes the key's upload slot for JSON too and refuses with 409 without reading the body", async () => {
    const { key, keyId } = await newKey();
    const held = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(held).not.toBeNull();
    let read = false;
    const fake = {
      headers: new Headers({ authorization: `Bearer ${key}`, "content-type": "application/json", "content-length": "10" }),
      get body() {
        read = true;
        return null;
      },
    } as unknown as Request;
    try {
      const refused = await POST(fake);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({ error: "extraction_busy" });
      expect(read).toBe(false);
    } finally {
      held?.();
    }
  });

  it("waits for a shared reception turn before reading a JSON body", async () => {
    const { botId, key, keyId } = await newKey();
    const t1 = await readTurns.take();
    const t2 = await readTurns.take();
    let settled = false;
    const pending = sendJson({ botId, name: "FAQ", text: "Waits for a reception turn before reading." }, { key }).then((response) => {
      settled = true;
      return response;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(settled).toBe(false);
      t1();
      const response = await pending;
      expect(response.status).toBe(202);
    } finally {
      t1();
      t2();
    }
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
  });

  it("cancels a streamed JSON body over 2 MiB without Content-Length, with 413, and frees its slot and turn", async () => {
    const { key, keyId } = await newKey();
    let cancelled = false;
    const chunk = new Uint8Array(512 * 1024).fill(0x61);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 10) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large" });
    expect(cancelled).toBe(true);
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
  });

  it("cancels a streamed multipart body over 20 MiB + 64 KiB without Content-Length, with 413, and frees its slot and turn", async () => {
    const { key, keyId } = await newKey();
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
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
  });

  it("answers 413 to a 16-digit declared Content-Length before reserving a slot or reading the body", async () => {
    const { key, keyId } = await newKey();
    let read = false;
    const fake = {
      headers: new Headers({ authorization: `Bearer ${key}`, "content-type": "application/json", "content-length": "9999999999999999" }),
      get body() {
        read = true;
        return null;
      },
    } as unknown as Request;
    const response = await POST(fake);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large" });
    expect(read).toBe(false);
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
  });

  it("limits 120 requests a minute per key through the route with Retry-After", async () => {
    const { key } = await newKey();
    for (let i = 0; i < 120; i++) expect((await sendJson({}, { key })).status).toBe(400);
    const refused = await sendJson({}, { key });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await refused.json()).toEqual({ error: "rate_limited" });
  });

  it("refuses the key over HTTP while the client is archived and accepts it again after restoring", async () => {
    const { clientId, botId, key } = await newKey();
    await archiveClient(admin, clientId);
    const refused = await sendJson({ botId, name: "FAQ", text: "Refused while archived." }, { key });
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "unauthorized" });
    await restoreClient(admin, clientId);
    expect((await sendJson({ botId, name: "FAQ", text: "Accepted after restoring." }, { key })).status).toBe(202);
  });

  it("rechecks the key after reading the body and answers 401 if it was revoked meanwhile", async () => {
    const { clientId, botId, key } = await newKey();
    const payload = new TextEncoder().encode(JSON.stringify({ botId, name: "FAQ", text: "Body read before the revocation." }));
    let revoked = false;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (revoked) return;
        revoked = true;
        await revokeIngestKey(admin, clientId);
        controller.enqueue(payload);
        controller.close();
      },
    });
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(await docsOf(botId)).toEqual([]);
  });

  it("maps an invalid file name to fields.file and ignores a __proto__ body key safely", async () => {
    const { botId, key } = await newKey();
    const longName = await sendMultipart({ botId }, new File(["x"], `${"a".repeat(201)}.txt`, { type: "text/plain" }), { key });
    expect(longName.status).toBe(400);
    expect(await longName.json()).toEqual({ error: "invalid_body", fields: { file: "too_long" } });
    const proto = await sendJson(null, {
      key,
      raw: `{"botId":"${botId}","name":"FAQ","text":"x","__proto__":"polluted"}`,
    });
    expect(proto.status).toBe(400);
    const body = (await proto.json()) as { error: string; fields: Record<string, string> };
    expect(body.error).toBe("invalid_body");
    expect(Object.getOwnPropertyDescriptor(body.fields, "__proto__")?.value).toBe("unknown");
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
