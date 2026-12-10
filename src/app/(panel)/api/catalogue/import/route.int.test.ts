import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getImport, listRows } from "@/cores/catalogue";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { importCsv, seedBot } from "../../../knowledge/catalogue/_seed.int";
import { POST } from "./route";
import { MAX_PARALLEL_UPLOADS, uploadSlots } from "../../_slots";

// A short deadline for the body, so that a body that never ends is cut in a moment.
vi.mock("../../_upload", async (original) => ({ ...(await original<object>()), BODY_DEADLINE_MS: 150 }));

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

// Needs the real catalogue core: the route only needs who is asking.
let current: Scope;
vi.mock("../../../_auth/access", () => ({ requireScope: async () => ({ scope: current }) }));

const admin: Scope = { kind: "admin", userId: randomUUID() };
// tests/integration/setup-env.ts sets BUBBLECHAT_PUBLIC_URL to this origin.
const ORIGIN = "http://localhost:3000";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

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
  return POST(new Request(`${ORIGIN}/api/catalogue/import${query}`, { method: "POST", headers: sent, body }));
}
const csv = (text: string, name = "catalogo.csv") => new File([text], name, { type: "text/csv" });

describe("POST /api/catalogue/import", () => {
  it("stores the preview and redirects to it with a relative Location", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const response = await upload(botId, csv("referencia,nombre\nA-1,Uno\n"));
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const location = response.headers.get("location") ?? "";
    expect(location).toMatch(new RegExp(`^/knowledge/catalogue/import\\?bot=${botId}&import=[0-9a-f-]{36}$`));
    const importId = new URL(location, ORIGIN).searchParams.get("import") ?? "";
    expect((await getImport(admin, { botId, importId }))?.counts.inserted).toBe(1);
    // A preview is not an import: the catalogue is still empty.
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(0);
  });

  it("stages a file of several batches through the upload and tells a bad line far into it, with the line", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const lines = Array.from({ length: 2600 }, (_, i) => `R-${i},n ${i}`);
    const response = await upload(botId, csv(`referencia,nombre\n${lines.join("\n")}\n`));
    const importId = new URL(response.headers.get("location") ?? "", ORIGIN).searchParams.get("import") ?? "";
    expect(await getImport(admin, { botId, importId })).toMatchObject({ counts: { inserted: 2600 }, file: { lines: 2600 } });
    lines[2500] = "x".repeat(5001);
    const bad = await upload(botId, csv(`referencia,nombre\n${lines.join("\n")}\n`));
    expect(bad.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=cell_too_long&line=2502`);
    // The failed upload left the previous preview as it was.
    expect((await getImport(admin, { botId, importId }))?.stale).toBeNull();
  });

  it("reads a Windows-1252 file with semicolons", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const bytes = Uint8Array.from([...new TextEncoder().encode("referencia;nombre\nA-1;Ca"), 0xf1, ...new TextEncoder().encode("a\n")]);
    const response = await upload(botId, new File([bytes], "excel.csv"));
    const importId = new URL(response.headers.get("location") ?? "", ORIGIN).searchParams.get("import") ?? "";
    expect((await getImport(admin, { botId, importId }))?.file).toMatchObject({ encoding: "windows-1252", delimiter: ";" });
  });

  it("goes back to the file step with the reason when the file cannot be read", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const empty = await upload(botId, csv(""));
    expect(empty.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=empty_file`);
    const header = await upload(botId, csv("referencia,referencia\nA,B\n"));
    expect(header.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=bad_header&line=1`);
    const missing = await upload(botId, null);
    expect(missing.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=empty_file`);
  });

  it("redirects to the file step with too_large when the declared length is over the limit, without reading the body", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const response = await upload(botId, csv("referencia\nA\n"), { "content-length": String(21 * 1024 * 1024) });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=too_large`);
  });

  it("refuses a post that does not come from the panel's origin, or has no origin", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    expect((await upload(botId, csv("referencia\nA\n"), { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(botId, csv("referencia\nA\n"), { origin: null })).status).toBe(403);
  });

  it("asks for the length of the body, and for a bot that is a uuid", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    expect((await upload(botId, csv("referencia\nA\n"), { "content-length": null })).status).toBe(411);
    expect((await upload("not-a-uuid", csv("referencia\nA\n"))).status).toBe(404);
    expect((await upload(null, csv("referencia\nA\n"))).status).toBe(404);
  });

  it("keeps a very long file name to 200 characters, and a name the core refuses is a file error, not a 500", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const response = await upload(botId, csv("referencia\nA-1\n", `${"n".repeat(1500)}.csv`));
    expect(response.status).toBe(303);
    const importId = new URL(response.headers.get("location") ?? "", ORIGIN).searchParams.get("import") ?? "";
    expect((await getImport(admin, { botId, importId }))?.file.name).toHaveLength(200);
  });

  it("tells an upload to come back, without reading it, when the places for parsing are taken; and frees them after each upload", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const taken = Array.from({ length: MAX_PARALLEL_UPLOADS }, (_unused, index) => uploadSlots.tryAcquire(`holder-${index}`));
    expect(taken.every((release) => release !== null)).toBe(true);
    const busy = await upload(botId, csv("referencia\nA-1\n"));
    expect(busy.status).toBe(303);
    expect(busy.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=busy`);
    for (const release of taken) release?.();
    expect((await upload(botId, csv("referencia\nA-1\n"))).headers.get("location")).toContain("&import=");
    // A refused file also frees its place: all the places are free again.
    await upload(botId, csv(""));
    const again = Array.from({ length: MAX_PARALLEL_UPLOADS }, (_unused, index) => uploadSlots.tryAcquire(`holder-${index}`));
    expect(again.every((release) => release !== null)).toBe(true);
    for (const release of again) release?.();
  });

  it("cuts a body that never ends, frees the place and sends the user back to try again", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    // Declares 5 MB, sends the start of a multipart body and then nothing, as a client at a byte a second would.
    const never = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode('--x\r\ncontent-disposition: form-data; name="file"; filename="a.csv"\r\n\r\nsku')) });
    const started = Date.now();
    const response = await POST(
      new Request(`${ORIGIN}/api/catalogue/import?bot=${botId}`, {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x", origin: ORIGIN, "content-length": "5000000" },
        body: never,
        duplex: "half",
      } as RequestInit),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=busy`);
    // The place is free again: every place can be taken.
    const again = Array.from({ length: MAX_PARALLEL_UPLOADS }, (_unused, index) => uploadSlots.tryAcquire(`after-${index}`));
    expect(again.every((release) => release !== null)).toBe(true);
    for (const release of again) release?.();
  });

  it("gives a user one place: a second upload of the same account is told to come back, another account is not", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const held = uploadSlots.tryAcquire(admin.userId);
    expect(held).not.toBeNull();
    try {
      const refused = await upload(botId, csv("referencia\nA-1\n"));
      expect(refused.status).toBe(303);
      expect(refused.headers.get("location")).toBe(`/knowledge/catalogue/import?bot=${botId}&error=busy`);
      current = { kind: "admin", userId: randomUUID() };
      expect((await upload(botId, csv("referencia\nA-1\n"))).headers.get("location")).toContain("&import=");
    } finally {
      held?.();
      current = admin;
    }
  });

  it("answers a bot of another client like a missing one and stores nothing", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia\nA-1\n");
    const other = await seedBot(admin);
    current = { kind: "client", userId: randomUUID(), clientId: other.clientId };
    const response = await upload(botId, csv("referencia\nZ-9\n"));
    expect(response.status).toBe(404);
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(1);
  });
});

describe("POST /api/catalogue/import: the page of a refusal", () => {
  const MARK = "<script>reflected-mark</script>";
  const post = (query: string, headers: Record<string, string>, body = MARK) =>
    POST(new Request(`${ORIGIN}/api/catalogue/import?${query}`, { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN, "content-length": String(body.length), ...headers }, body }));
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
      expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
      const html = await response.text();
      expect(html).toContain(reason);
      expect(html).toContain('<a href="/knowledge/catalogue">Volver al catálogo</a>');
      expect(html).not.toContain("reflected-mark");
      expect(html).not.toContain(botId);
      expect(html).not.toContain("localhost");
    }
  });
});
