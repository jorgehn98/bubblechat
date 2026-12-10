import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { admin, asClient, person, signedIn } from "../_test-kit";
import * as route from "./route";

let current: ScopeResult;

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

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const body = (fields: Array<[string, string]>) => new URLSearchParams(fields).toString();
const post = (fields: Array<[string, string]>, headers: Record<string, string> = {}, raw?: string) =>
  route.POST(
    new NextRequest("http://localhost/privacy/export", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(raw ?? body(fields))), ...headers },
      body: raw ?? body(fields),
    }),
  );
const exports = async () => ((await getDb().execute<{ n: number }>(sql`select count(*)::int as n from plt_audit_log where action = 'privacy.export'`))[0] as { n: number }).n;

describe("POST /privacy/export", () => {
  it("is a POST only: there is no GET that could be prefetched or followed from a link", () => {
    expect(Object.keys(route).toSorted()).toEqual(["POST"]);
  });

  it("answers the JSON of the ticked leads and conversations as a download that no cache keeps, and audits each subject", async () => {
    const p = await person(`export.${randomUUID().slice(0, 8)}@example.test`);
    const before = await exports();
    const response = await post([["leadIds", p.leadId], ["conversationIds", p.conversationId], ["conversationIds", p.mention]]);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="privacy-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const json = (await response.json()) as { format: number; leads: Array<{ id: string }>; conversations: Array<{ conversation: { id: string } }>; external: unknown };
    expect(json.format).toBe(1);
    expect(json.leads.map((lead) => lead.id)).toEqual([p.leadId]);
    expect(json.conversations.map((c) => c.conversation.id).toSorted()).toEqual([p.conversationId, p.mention].toSorted());
    expect(json.external).toEqual({ deliveredLeads: [], externalToolCalls: [] });
    expect(await exports()).toBe(before + 3);
  });

  it("answers a client user with the 404 of an admin route and the sign-in page for someone not signed in, exporting nothing", async () => {
    const p = await person(`export.${randomUUID().slice(0, 8)}@example.test`);
    const before = await exports();
    current = signedIn(asClient(p.clientId));
    await expect(post([["leadIds", p.leadId]])).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(post([["leadIds", p.leadId]])).rejects.toThrow("redirect:/login");
    expect(await exports()).toBe(before);
  });

  it("refuses a request the browser says comes from another site before reading or auditing anything, and allows the panel's own, a typed address and no header", async () => {
    const p = await person(`export.${randomUUID().slice(0, 8)}@example.test`);
    const before = await exports();
    for (const site of ["cross-site", "same-site"]) {
      const response = await post([["leadIds", p.leadId]], { "sec-fetch-site": site });
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
    expect(await exports()).toBe(before);
    for (const site of ["same-origin", "none"]) expect((await post([["leadIds", p.leadId]], { "sec-fetch-site": site })).status).toBe(200);
    expect((await post([["leadIds", p.leadId]])).status).toBe(200);
  });

  it("refuses with a 400 and exports nothing when the ids are missing, malformed, too many or not a form", async () => {
    const before = await exports();
    const many = Array.from({ length: 201 }, (): [string, string] => ["conversationIds", randomUUID()]);
    for (const fields of [[], [["leadIds", "not-an-id"]], [["leadIds", randomUUID()], ["conversationIds", "x"]], many] as Array<Array<[string, string]>>) {
      const response = await post(fields);
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const json = await route.POST(new NextRequest("http://localhost/privacy/export", { method: "POST", headers: { "content-type": "application/json", "content-length": "2" }, body: "{}" }));
    expect(json.status).toBe(400);
    expect(await exports()).toBe(before);
  });

  it("refuses a body that does not say how long it is with a 411, and one with a length that is not a number with a 413", async () => {
    const p = await person(`export.${randomUUID().slice(0, 8)}@example.test`);
    const before = await exports();
    const request = (headers: Record<string, string>) =>
      new NextRequest("http://localhost/privacy/export", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: `leadIds=${p.leadId}` });
    expect((await route.POST(request({}))).status).toBe(411);
    expect((await route.POST(request({ "content-length": "abc" }))).status).toBe(413);
    expect(await exports()).toBe(before);
  });

  it("refuses a body past its bound with a 413 before reading it", async () => {
    const response = await post([], { "content-length": String(1024 * 1024) }, "leadIds=x");
    expect(response.status).toBe(413);
  });
});
