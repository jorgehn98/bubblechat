import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createAlertKey } from "@/cores/alerts";
import { createClient } from "@/cores/clients";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "./route";

const ENDPOINT = "http://localhost:3000/api/alerts";
const admin: Scope = { kind: "admin", userId: randomUUID() };
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterEach(() => vi.restoreAllMocks());
afterAll(() => closeDb());

/** A client of its own with its key, so the per-key limit of one test never reaches another. */
async function newKey() {
  const clientId = (await createClient(admin, { name: `Alerts route ${randomUUID().slice(0, 8)}` })).id;
  return { clientId, key: (await createAlertKey(admin, clientId)).key };
}

function send(body: unknown, { key, headers = {} }: { key?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  const all = new Headers({ "content-type": "application/json", ...headers });
  if (key !== undefined) all.set("authorization", `Bearer ${key}`);
  return POST(new Request(ENDPOINT, { method: "POST", headers: all, body: typeof body === "string" ? body : JSON.stringify(body) }));
}

const alert = { level: "error", source: "n8n", title: "Orders workflow failed" };

/** What the tests read of an answer. */
const answerOf = async (response: Response) => ({
  status: response.status,
  cacheControl: response.headers.get("cache-control"),
  cors: response.headers.get("access-control-allow-origin"),
  body: await response.json(),
});
/** Every answer is uncached and has no CORS header. */
const expected = (status: number, body: unknown) => ({ status, cacheControl: "no-store", cors: null, body });

describe("POST /api/alerts", () => {
  it("answers 202 with the id of the stored alert", async () => {
    const { clientId, key } = await newKey();
    const response = await send({ ...alert, detail: "Sheet could not be read", url: "https://n8n.example.com/execution/7" }, { key });
    expect(response.status).toBe(202);
    const { id } = (await response.json()) as { id: string };
    expect(await rows(sql`select client_id, title, detail from alr_alerts where id = ${id}`)).toEqual([
      { client_id: clientId, title: "Orders workflow failed", detail: "Sheet could not be read" },
    ]);
  });

  it("answers 401 the same to a missing, malformed, unknown or non-bearer key, with the bearer challenge", async () => {
    for (const options of [{}, { key: "nope" }, { key: `bcalr_${"A".repeat(43)}` }, { headers: { authorization: "Basic YTpi" } }]) {
      const response = await send(alert, options);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(await answerOf(response)).toEqual(expected(401, { error: "unauthorized" }));
    }
    // Even with a body that is not JSON: the key is checked first.
    expect(await answerOf(await send("not json"))).toEqual(expected(401, { error: "unauthorized" }));
  });

  it("answers 400 with the fields and codes of an invalid body, JSON or not", async () => {
    const { key } = await newKey();
    expect(await answerOf(await send({ ...alert, title: "", url: "ftp://example.com" }, { key }))).toEqual(expected(400, {
      error: "invalid_body",
      fields: { title: "required", url: "invalid_url" },
    }));
    expect(await answerOf(await send({ level: alert.level, source: alert.source }, { key }))).toEqual(expected(400, { error: "invalid_body", fields: { title: "required" } }));
    expect(await answerOf(await send("{not json", { key }))).toEqual(expected(400, { error: "invalid_body", fields: { input: "invalid" } }));
  });

  it("answers 422 to a bot that is not the client's", async () => {
    const { key } = await newKey();
    expect(await answerOf(await send({ ...alert, botId: randomUUID() }, { key }))).toEqual(expected(422, { error: "bot_not_found" }));
  });

  it("refuses a body over 16 KiB before looking at the key, declared or streamed", async () => {
    expect(await answerOf(await send("x".repeat(16 * 1024 + 1)))).toEqual(expected(413, { error: "too_large" }));

    // Without Content-Length: the stream itself is bounded.
    const chunk = new TextEncoder().encode("x".repeat(4 * 1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ === 100) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const streamed = await POST(new Request(ENDPOINT, { method: "POST", body, duplex: "half" } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(10);
  });

  it("answers 429 with Retry-After past 120 alerts a minute of one key", async () => {
    const { key } = await newKey();
    for (let i = 0; i < 120; i++) expect((await send(alert, { key })).status).toBe(202);
    const refused = await send(alert, { key });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await answerOf(refused)).toEqual(expected(429, { error: "rate_limited" }));
    expect((await send(alert, { key: (await newKey()).key })).status).toBe(202);
  });

  it("answers 405 to every other method", async () => {
    for (const handler of [GET, DELETE, PUT, PATCH, HEAD, OPTIONS]) {
      const response = handler();
      expect(response.headers.get("allow")).toBe("POST");
      expect(await answerOf(response)).toEqual(expected(405, { error: "method_not_allowed" }));
    }
  });

  it("logs a failure as a code alone, never the key or the body", async () => {
    const { key } = await newKey();
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const secret = `mk-${randomUUID()}`;
    await getDb().execute(sql.raw("create function alerts_test_fail() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$"));
    await getDb().execute(sql.raw("create trigger alerts_test_fail before insert on alr_alerts for each row execute function alerts_test_fail()"));
    try {
      expect(await answerOf(await send({ ...alert, title: secret, detail: secret }, { key }))).toEqual(expected(500, { error: "internal" }));
      await send({ ...alert, title: "" }, { key });
      await send(alert, { key: "nope" });
    } finally {
      await getDb().execute(sql.raw("drop trigger alerts_test_fail on alr_alerts"));
      await getDb().execute(sql.raw("drop function alerts_test_fail()"));
    }
    const logged = logs.flatMap((spy) => spy.mock.calls).map((call) => call.join(" "));
    expect(logged).toEqual(["Alert request failed: P0001"]);
    for (const value of [secret, key.slice(6)]) expect(logged.join("\n")).not.toContain(value);
  });
});