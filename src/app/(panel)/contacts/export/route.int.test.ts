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

const get = (query = "") => GET(new NextRequest(`http://localhost/contacts/export${query}`));
const body = async (response: Response) => (await response.text()).replace(/^\uFEFF/, "");

describe("GET /contacts/export", () => {
  it("answers a CSV download that no cache keeps, in the panel's language", async () => {
    const seeded = await seedClient("ana@example.test");
    const response = await get(`?bot=${seeded.botId}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="contacts-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    // The BOM spreadsheets need, in the bytes (a text decoder would drop it).
    expect(Array.from(bytes.slice(0, 3))).toStrictEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    // Spanish: the form's labels in Spanish and the semicolon.
    expect(text).toContain("Correo electrónico;Nombre;Teléfono;Fecha;Bot;Conversación;Envío");
    expect(text).toContain("ana@example.test;Ana;+34600111222;");
  });

  it("follows the panel's locale: English labels and a comma", async () => {
    const seeded = await seedClient("ana@example.test");
    locale = "en";
    expect(await body(await get(`?bot=${seeded.botId}`))).toContain("Email,Name,Phone,Date,Bot,Conversation,Delivery");
  });

  it("applies the list's filters: bot, delivery and the last day counting", async () => {
    const a = await seedClient("ana@example.test");
    const b = await seedClient("luis@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${a.leadId}`);

    const all = await body(await get());
    expect(all).toContain("ana@example.test");
    expect(all).toContain("luis@example.test");
    expect(await body(await get(`?bot=${b.botId}`))).not.toContain("ana@example.test");
    const failed = await body(await get("?delivery=failed"));
    expect(failed).toContain("ana@example.test");
    expect(failed).not.toContain("luis@example.test");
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

    // Naming the other client's bot gives an empty export: the header and no rows, not an error that confirms the bot exists.
    const foreign = await get(`?bot=${theirs.botId}`);
    expect(foreign.status).toBe(200);
    const text = await body(foreign);
    expect(text).not.toContain("luis@example.test");
    expect(text.trim().split(/\r?\n/)).toHaveLength(1);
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
