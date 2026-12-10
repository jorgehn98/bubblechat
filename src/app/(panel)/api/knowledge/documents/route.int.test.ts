import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { getDocument } from "@/cores/knowledge";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type * as Jobs from "@/platform/jobs";

import { clientUser, documentsOf, seedBot } from "../../../knowledge/_seed.int";
import { readTurns, userUploads } from "./_intake";
import { POST } from "./route";

const hoisted = vi.hoisted(() => ({ sent: [] as { name: string; data: unknown }[], scopes: [] as Scope[] }));

// The queue is not running in tests: the document stays processing and the job is only recorded.
vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async (name: string, data: unknown) => {
    hoisted.sent.push({ name, data });
    return "job";
  },
}));

// A short deadline for the body, so that a body that never ends is cut in a moment.
vi.mock("../../_upload", async (original) => ({ ...(await original<object>()), BODY_DEADLINE_MS: 150 }));

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

// Needs the real knowledge core: the route only needs who is asking.
let current: Scope;
// `hoisted.scopes` hands a different user to each of the next requests, for the tests that send several at once.
vi.mock("../../../_auth/access", () => ({ requireScope: async () => ({ scope: hoisted.scopes.shift() ?? current }) }));

const admin: Scope = { kind: "admin", userId: randomUUID() };
// tests/integration/setup-env.ts sets BUBBLECHAT_PUBLIC_URL to this origin.
const ORIGIN = "http://localhost:3000";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  hoisted.sent.length = 0;
  hoisted.scopes.length = 0;
  current = admin;
});

/** A multipart upload as a browser sends it: with its length and the page's origin. */
async function upload(botId: string | null, file: File | null, headers: Record<string, string | null> = {}): Promise<Response> {
  const data = new FormData();
  if (file) data.append("file", file);
  const encoded = new Response(data);
  const body = await encoded.arrayBuffer();
  const sent: Record<string, string> = { "content-type": encoded.headers.get("content-type") ?? "", origin: ORIGIN, "content-length": String(body.byteLength) };
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) delete sent[name];
    else sent[name] = value;
  }
  const query = botId === null ? "" : `?bot=${botId}`;
  return POST(new Request(`${ORIGIN}/api/knowledge/documents${query}`, { method: "POST", headers: sent, body }));
}
const markdown = (text: string, name = "guide.md") => new File([text], name, { type: "text/markdown" });
// Under 100 useful characters a file counts as having no text.
const GUIDE = "# Returns\n\nReturns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt for the refund.\n";

describe("POST /api/knowledge/documents", () => {
  it("stores the file as a document waiting to be ingested and redirects to the page with a relative Location", async () => {
    const { botId } = await seedBot(admin);
    const response = await upload(botId, markdown(GUIDE));
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}`);
    const [document, ...others] = await documentsOf(admin, botId);
    expect(others).toEqual([]);
    expect(document).toMatchObject({ botId, name: "guide.md", type: "md", status: "processing" });
    expect(hoisted.sent).toEqual([{ name: "knowledge.ingest", data: { documentId: document?.id } }]);
  });

  it("lets a client user add a file to its own bot", async () => {
    const { botId, clientId } = await seedBot(admin);
    current = clientUser(clientId);
    const response = await upload(botId, markdown(GUIDE));
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}`);
    expect(await documentsOf(admin, botId)).toHaveLength(1);
  });

  it.each([
    ["a type the core does not read", () => new File(["x"], "notes.exe"), "unsupported_type"],
    ["a file with nothing worth reading", () => markdown(" \n\n "), "no_text"],
    ["a file over its type's limit", () => markdown("a".repeat(2 * 1024 * 1024 + 1)), "too_large"],
  ])("goes back to the page with the code of the refusal for %s, and stores nothing", async (_, file, code) => {
    const { botId } = await seedBot(admin);
    const response = await upload(botId, file());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=${code}`);
    expect(await documentsOf(admin, botId)).toEqual([]);
    expect(hoisted.sent).toEqual([]);
  });

  it("goes back with a generic error, not a 500, when the core refuses the request itself (a name that is only a path)", async () => {
    const { botId } = await seedBot(admin);
    const response = await upload(botId, new File([GUIDE], "folder/"));
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=invalid`);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("points at the file field when the browser posts the form with no file chosen (an empty part with no name)", async () => {
    const { botId } = await seedBot(admin);
    // Written by hand: FormData's own encoder leaves out the empty filename a browser sends.
    const body = '--X\r\nContent-Disposition: form-data; name="file"; filename=""\r\nContent-Type: application/octet-stream\r\n\r\n\r\n--X--\r\n';
    const headers = { "content-type": "multipart/form-data; boundary=X", origin: ORIGIN, "content-length": String(body.length) };
    const response = await POST(new Request(`${ORIGIN}/api/knowledge/documents?bot=${botId}`, { method: "POST", headers, body }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=no_file`);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("replaces a document of the same name instead of adding a second one", async () => {
    const { botId } = await seedBot(admin);
    await upload(botId, markdown(GUIDE));
    await upload(botId, markdown(GUIDE.replace("thirty", "sixty")));
    const documents = await documentsOf(admin, botId);
    // The first is still processing, so it is dropped for the new one (nothing is answering yet).
    expect(documents.map((d) => d.name)).toEqual(["guide.md"]);
    expect(await getDocument(admin, documents[0]?.id ?? "")).toMatchObject({ preview: expect.stringContaining("sixty") });
  });

  it("answers a bot of another client like a missing one and stores nothing", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    current = clientUser(mine.clientId);
    const response = await upload(theirs.botId, markdown(GUIDE));
    expect(response.status).toBe(404);
    expect(await documentsOf(admin, theirs.botId)).toEqual([]);
    expect(hoisted.sent).toEqual([]);
  });

  it("refuses a post that does not come from the panel's origin, or has no origin", async () => {
    const { botId } = await seedBot(admin);
    expect((await upload(botId, markdown(GUIDE), { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(botId, markdown(GUIDE), { origin: null })).status).toBe(403);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("asks for the length of the body and for a bot that is a uuid", async () => {
    const { botId } = await seedBot(admin);
    expect((await upload(botId, markdown(GUIDE), { "content-length": null })).status).toBe(411);
    expect((await upload("not-a-uuid", markdown(GUIDE))).status).toBe(404);
    expect((await upload(null, markdown(GUIDE))).status).toBe(404);
  });

  it("goes back with too_large when the declared length is over the upload limit, without reading the body", async () => {
    const { botId } = await seedBot(admin);
    const response = await upload(botId, markdown(GUIDE), { "content-length": String(21 * 1024 * 1024) });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=too_large`);
  });

  it("does not refuse uploads that arrive together: five users sending a PDF at once all get their document, queued", async () => {
    const { botId } = await seedBot(admin);
    const pdf = new Uint8Array(readFileSync(fileURLToPath(new URL("../../../../../cores/knowledge/fixtures/normal.pdf", import.meta.url))));
    const users = Array.from({ length: 5 }, () => ({ kind: "admin", userId: randomUUID() }) satisfies Scope);
    hoisted.scopes.push(...users);
    const responses = await Promise.all(users.map((_user, index) => upload(botId, new File([pdf], `manual-${index}.pdf`, { type: "application/pdf" }))));
    expect(responses.map((response) => response.headers.get("location"))).toEqual(Array.from({ length: 5 }, () => `/knowledge?bot=${botId}`));
    const documents = await documentsOf(admin, botId);
    expect(documents.map((d) => d.status)).toEqual(Array.from({ length: 5 }, () => "queued"));
    expect(hoisted.sent.map((job) => job.name)).toEqual(Array.from({ length: 5 }, () => "knowledge.extract"));
  });

  it("frees the user's place and its turn after every upload, whether it was stored, refused or not a form", async () => {
    const { botId } = await seedBot(admin);
    await upload(botId, markdown(GUIDE));
    await upload(botId, new File(["x"], "notes.exe"));
    await POST(new Request(`${ORIGIN}/api/knowledge/documents?bot=${botId}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "text/plain", "content-length": "1" }, body: "x" }));
    const again = userUploads.tryAcquire(admin.userId);
    expect(again).not.toBeNull();
    again?.();
    // Both turns can be taken at once, and a third waits: nothing is left held.
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
  });

  it("cuts a body that never ends, frees the place and answers with a code", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    // Declares 5 MB, sends the start of a multipart body and then nothing, as a client at a byte a second would.
    const never = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode("--x\r\ncontent-disposition: form-data; name=\"file\"; filename=\"a.txt\"\r\n\r\nabc")) });
    const started = Date.now();
    const response = await POST(
      new Request(`${ORIGIN}/api/knowledge/documents?bot=${botId}`, {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x", origin: ORIGIN, "content-length": "5000000" },
        body: never,
        duplex: "half",
      } as RequestInit),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=extraction_timeout`);
    // Its place and its turn are free again.
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
    const place = userUploads.tryAcquire(admin.userId);
    expect(place).not.toBeNull();
    place?.();
  });

  it("gives a user one place: a second upload of the same account is told to come back, another account is not", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const held = userUploads.tryAcquire(admin.userId);
    expect(held).not.toBeNull();
    try {
      const refused = await upload(botId, markdown(GUIDE));
      expect(refused.status).toBe(303);
      expect(refused.headers.get("location")).toBe(`/knowledge?bot=${botId}&add=file&error=extraction_busy`);
      current = { kind: "admin", userId: randomUUID() };
      expect((await upload(botId, markdown(GUIDE))).headers.get("location")).toContain(`/knowledge?bot=${botId}`);
    } finally {
      held?.();
      current = admin;
    }
  });

  it("answers 400 to a body that is not multipart or has no file", async () => {
    const { botId } = await seedBot(admin);
    const text = await POST(new Request(`${ORIGIN}/api/knowledge/documents?bot=${botId}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "text/plain", "content-length": "1" }, body: "x" }));
    expect(text.status).toBe(400);
    expect((await upload(botId, null)).status).toBe(400);
  });
});

describe("POST /api/knowledge/documents: the page of a refusal", () => {
  const MARK = "<script>reflected-mark</script>";
  const post = (query: string, headers: Record<string, string>, body = MARK) =>
    POST(new Request(`${ORIGIN}/api/knowledge/documents?${query}`, { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN, "content-length": String(body.length), ...headers }, body }));
  const mark = encodeURIComponent(MARK);

  it("answers 400, 403, 404 and 411 with a page that says why, links back and reflects nothing of the request", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const cases: Array<[number, string, () => Promise<Response>]> = [
      [400, "formato esperado", () => post(`bot=${botId}&x=${mark}`, { "x-mark": MARK })],
      [403, "tiene que coincidir con la dirección", () => post(`bot=${botId}&x=${mark}`, { origin: "https://reflected-mark.example" })],
      [404, "no existe o no tienes acceso", () => post(`bot=${mark}`, {})],
      [411, "no indicaba el tamaño", () => post(`bot=${botId}`, { "content-length": MARK })],
    ];
    for (const [status, reason, send] of cases) {
      const response = await send();
      expect(response.status).toBe(status);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const html = await response.text();
      expect(html).toContain(reason);
      expect(html).toContain('<a href="/knowledge">Volver a Conocimiento</a>');
      expect(html).not.toContain("reflected-mark");
      expect(html).not.toContain(botId);
      expect(html).not.toContain("localhost");
    }
  });
});
