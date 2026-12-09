import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { importCsv, seedBot } from "../_seed.int";
import { GET } from "./route";

let current: Scope;
vi.mock("../../../_auth/access", () => ({ requireScope: async () => ({ scope: current }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const get = (bot: string | null) => GET(new Request(`http://localhost:3000/knowledge/catalogue/export${bot === null ? "" : `?bot=${bot}`}`));

describe("GET /knowledge/catalogue/export", () => {
  it("downloads the catalogue as a private CSV, with the Spanish separator", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nA-1,Uno\n");
    const response = await get(botId);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.csv"$/);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    // text() would drop the BOM that makes Excel read UTF-8: look at the bytes.
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe("referencia;nombre\r\nA-1;Uno\r\n");
  });

  it("goes back to the page with the no-columns notice, not to a 500, before the first import", async () => {
    current = admin;
    const { botId } = await seedBot(admin);
    const response = await get(botId);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/knowledge/catalogue?bot=${botId}&problem=no_columns`);
  });

  it("answers a bot of another client, a malformed id and no id as missing", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia\nA-1\n");
    const other = await seedBot(admin);
    current = { kind: "client", userId: randomUUID(), clientId: other.clientId };
    expect((await get(botId)).status).toBe(404);
    expect((await get("nope")).status).toBe(404);
    expect((await get(null)).status).toBe(404);
  });
});
