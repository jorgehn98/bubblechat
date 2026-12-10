import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { NextRequest } from "next/server";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { sql } from "drizzle-orm";

import { admin, seedClient, signedIn } from "../_test-kit";
import { GET } from "./route";

let current: ScopeResult;
let locale = "es";

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => locale }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
  locale = "es";
});

const get = (query = "", headers: Record<string, string> = {}) => GET(new NextRequest(`http://localhost/contacts/export${query}`, { headers }));
const body = async (response: Response) => (await response.text()).replace(/^\uFEFF/, "");

describe("GET /contacts/export", () => {
  it("answers a CSV download that no cache keeps, in the panel's language", async () => {
    const seeded = await seedClient("ana@example.test");
    const response = await get(`?bot=${seeded.botId}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="contacts-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("x-export-truncated")).toBe(false);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // The BOM spreadsheets need, in the bytes (a text decoder would drop it).
    expect(Array.from(bytes.slice(0, 3))).toStrictEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    // Spanish: the form's labels in Spanish and the semicolon.
    expect(text).toContain("Correo electrónico;Nombre;Teléfono;Fecha;Bot;Conversación;Envío");
    expect(text).toContain("ana@example.test;Ana;+34600111222;");
  });

  it("says in a header and in the file name that the export was cut at the core's limit", async () => {
    const seeded = await seedClient("ana@example.test");
    await getDb().execute(sql`
      insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
      select ${seeded.botId}, ${seeded.clientId}, gen_random_uuid(), ${seeded.appearanceId}, 'es',
        jsonb_build_object('email', 'p' || n || '@example.test'), 'p' || n || '@example.test', now() - make_interval(secs => n)
      from generate_series(1, 50000) as n`);
    const response = await get(`?bot=${seeded.botId}`);
    expect(response.headers.get("x-export-truncated")).toBe("1");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="contacts-\d{4}-\d{2}-\d{2}-truncated\.csv"$/);
    expect((await body(response)).split(/\r\n/)).toHaveLength(50_000 + 2);
  }, 30_000);

  it("refuses a request the browser says comes from another site, and exports for the panel's own page, a typed address and a client without the header", async () => {
    const seeded = await seedClient("ana@example.test");
    const before = (await getDb().execute(sql`select count(*)::int as n from plt_audit_log where action = 'leads.export'`))[0] as { n: number };
    for (const site of ["cross-site", "same-site"]) {
      const response = await get(`?bot=${seeded.botId}`, { "sec-fetch-site": site });
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("");
    }
    // Refused before anything is read or audited.
    const after = (await getDb().execute(sql`select count(*)::int as n from plt_audit_log where action = 'leads.export'`))[0] as { n: number };
    expect(after.n).toBe(before.n);
    for (const site of ["same-origin", "none"]) expect((await get(`?bot=${seeded.botId}`, { "sec-fetch-site": site })).status).toBe(200);
    expect((await get(`?bot=${seeded.botId}`)).status).toBe(200);
  });

  it("gives a client user delivered or not delivered, and nothing finer, in the file", async () => {
    const mine = await seedClient("ana@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${mine.leadId}`);
    current = signedIn(mine.client);
    const csv = await body(await get());
    expect(csv).toContain(";Sin entregar\r\n");
    expect(csv).not.toMatch(/Fallido|Pendiente|Sin webhook|http_502/);
    current = signedIn(admin);
    expect(await body(await get(`?bot=${mine.botId}`))).toContain(";Fallido\r\n");
  });

  it("follows the panel's locale: English labels and a comma", async () => {
    const seeded = await seedClient("ana@example.test");
    locale = "en";
    expect(await body(await get(`?bot=${seeded.botId}`))).toContain("Email,Name,Phone,Date,Bot,Conversation,Delivery");
  });

  it("applies the list's filters: bot, delivery and the last day counting", async () => {
    const a = await seedClient("ana@example.test");
    // An address no other file leaves failed: the files of a run share the database.
    const b = await seedClient("marta@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${a.leadId}`);

    const all = await body(await get());
    expect(all).toContain("ana@example.test");
    expect(all).toContain("marta@example.test");
    expect(await body(await get(`?bot=${b.botId}`))).not.toContain("ana@example.test");
    const failed = await body(await get("?delivery=failed"));
    expect(failed).toContain("ana@example.test");
    expect(failed).not.toContain("marta@example.test");
    // Today's leads are inside a range that ends today.
    const today = new Date().toISOString().slice(0, 10);
    expect(await body(await get(`?from=${today}&to=${today}&bot=${a.botId}`))).toContain("ana@example.test");
  });

  it("exports to a client user only its own contacts, and never those of a bot of another client", async () => {
    const mine = await seedClient("ana@example.test");
    const theirs = await seedClient("luis@example.test");
    current = signedIn(mine.client);

    const own = await body(await get());
    expect(own).toContain("ana@example.test");
    expect(own).not.toContain("luis@example.test");

    // Naming the other client's bot is a 404, the same as a bot that does not exist: it confirms nothing.
    const foreign = await get(`?bot=${theirs.botId}`);
    expect(foreign.status).toBe(404);
    expect(await foreign.text()).toBe("");
    expect((await get("?bot=2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11")).status).toBe(404);
    expect((await get(`?bot=${mine.botId}`)).status).toBe(200);
  });

  it("does not let a client user filter by the delivery states it cannot see", async () => {
    const mine = await seedClient("ana@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${mine.leadId}`);
    current = signedIn(mine.client);
    // `failed` is not an option for it: the filter is dropped, as the list does, and nothing is revealed by what stays out.
    expect(await body(await get("?delivery=pending"))).toContain("ana@example.test");
    expect(await body(await get("?delivery=failed"))).toContain("ana@example.test");
    expect(await body(await get("?delivery=delivered"))).not.toContain("ana@example.test");
  });

  it("sends someone who is not signed in to the sign-in page, without exporting", async () => {
    await seedClient("ana@example.test");
    current = { status: "anonymous" };
    await expect(get()).rejects.toThrow("redirect:/login");
  });
});
