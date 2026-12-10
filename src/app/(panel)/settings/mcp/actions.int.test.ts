import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { listMcpTokens, validMcpToken } from "@/cores/access";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { createMcpTokenAction, revokeMcpTokenAction } from "./actions";
import McpAccessPage from "./page";

const admin = vi.hoisted(() => ({ kind: "admin" as const, userId: "" }));
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
// The shell reads the brand; the page's own markup is what is under test.
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

// acc_user holds one admin only, and the files of a run share the database: this is the admin that is there, or one
// this file adds and takes away again.
let added = false;

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  const db = getDb();
  const [existing] = await db.execute<{ id: string }>(sql`select id from acc_user where role = 'admin'`);
  added = existing === undefined;
  const [row] = existing
    ? [existing]
    : await db.execute<{ id: string }>(sql`insert into acc_user (name, email, role) values ('Admin', ${`${randomUUID()}@example.test`}, 'admin') returning id`);
  admin.userId = (row as { id: string }).id;
});
beforeEach(() => getDb().execute(sql`delete from acc_mcp_tokens`));
afterAll(async () => {
  await getDb().execute(sql`delete from acc_mcp_tokens`);
  if (added) await getDb().execute(sql`delete from acc_user where id = ${admin.userId}`);
  await closeDb();
});

const create = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return createMcpTokenAction(data);
};
const page = async () => renderToStaticMarkup(await McpAccessPage());
/** The creation form's fieldset is disabled: nothing in it can be typed or sent. */
const formDisabled = (html: string) => /<fieldset[^>]* disabled=""/.test(html);
const scope = admin as Scope;

describe("the MCP access screen", () => {
  it("hands the new token to the action's result and to nothing the page renders afterwards", async () => {
    const result = await create({ name: "  Laptop  ", personalData: "on", expiresInDays: "30" });
    const token = result.created?.token as string;
    expect(result).toEqual({ created: { name: "Laptop", token: expect.stringMatching(/^bcmcp_[A-Za-z0-9_-]{43}$/), personalData: true } });
    expect(await validMcpToken(token)).toMatchObject({ personalData: true });

    const html = await page();
    expect(html).toContain("Laptop");
    expect(html).toContain(`${token.slice(0, 12)}…`);
    expect(html).not.toContain(token.slice(12));
    expect(html).toContain("http://localhost:3000/api/mcp");
    expect(formDisabled(html)).toBe(false);
  });

  it("creates without personal data or expiry when neither is chosen", async () => {
    await create({ name: "CI", expiresInDays: "" });
    expect(await listMcpTokens(scope)).toMatchObject([{ name: "CI", personalData: false, expiresAt: null }]);
    const html = await page();
    expect(html).toContain("Never");
    expect(html).toContain("No expiry");
  });

  it("refuses a bad field in place, keeping what was sent, and creates nothing", async () => {
    expect(await create({ name: "  ", personalData: "on", expiresInDays: "90" })).toEqual({
      createForm: { values: { name: "  ", personalData: true, expiresInDays: "90" }, errors: { name: "Fill in this field." } },
    });
    expect((await create({ name: "n".repeat(61), expiresInDays: "" })).createForm?.errors).toEqual({ name: "Use at most 60 characters." });
    expect((await create({ name: "x", expiresInDays: "forever" })).createForm?.errors).toEqual({ expiresInDays: "This value is not valid: check it." });
    expect(await listMcpTokens(scope)).toEqual([]);
  });

  it("closes the form at 10 active tokens and says why to a creation sent anyway", async () => {
    for (let i = 0; i < 10; i++) await create({ name: `t${i}`, expiresInDays: "" });
    const full = await page();
    expect(formDisabled(full)).toBe(true);
    expect(full).toContain("There are already 10 active tokens, the maximum.");

    const refused = await create({ name: "one more", expiresInDays: "" });
    expect(refused.created).toBeUndefined();
    expect(refused.createForm?.errors).toEqual({ form: "There are already as many active tokens as allowed. Revoke one to create another." });
    expect(await listMcpTokens(scope)).toHaveLength(10);
  });

  it("revokes a token, and says so when there is nothing to revoke", async () => {
    const token = (await create({ name: "Old laptop", expiresInDays: "" })).created?.token as string;
    const [row] = await listMcpTokens(scope);
    expect(await revokeMcpTokenAction(row?.id as string)).toEqual({ notice: { tone: "success", text: "Token revoked." } });
    expect(await validMcpToken(token)).toBeNull();
    expect(await page()).toContain("Revoked");
    expect(await revokeMcpTokenAction(randomUUID())).toEqual({ notice: { tone: "danger", text: "It no longer exists or you do not have access to it." } });
  });
});
