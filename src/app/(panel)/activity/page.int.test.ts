import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { createClient } from "@/cores/clients";
import { record as audit } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { record as event } from "@/platform/events";

import ClientsPage from "../clients/page";
import ActivityPage from "./page";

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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
// The shell reads the brand and the client's name; the page's own markup is what is under test.
vi.mock("../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

const signedIn = (scope: Scope): ScopeResult => ({ status: "ok", scope, account: { name: "Test", email: "test@example.test" } });

// acc_user holds one admin only, and the files of a run share the database: this is the admin that is there, or one
// this file adds and takes away again (another file bootstraps its own, and expects to be the one that did).
let admin: { id: string; name: string; scope: Scope };
let added = false;

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  const [existing] = await getDb().execute<{ id: string; name: string }>(sql`select id, name from acc_user where role = 'admin'`);
  added = existing === undefined;
  const found = existing ?? (await insertAdmin("Ana Pérez"));
  admin = { ...found, scope: { kind: "admin", userId: found.id } };
});
afterAll(async () => {
  if (added) await getDb().execute(sql`delete from acc_user where id = ${admin.id}`);
  await closeDb();
});
beforeEach(async () => {
  await getDb().execute(sql`delete from plt_events`);
  await getDb().execute(sql`delete from plt_audit_log`);
});

const activity = async (query: Record<string, string> = {}) => renderToStaticMarkup(await ActivityPage({ searchParams: Promise.resolve(query) }));
const clients = async () => renderToStaticMarkup(await ClientsPage({ searchParams: Promise.resolve({}) }));

async function insertAdmin(name: string): Promise<{ id: string; name: string }> {
  const [row] = await getDb().execute<{ id: string; name: string }>(
    sql`insert into acc_user (name, email, role) values (${name}, ${`${randomUUID()}@example.test`}, 'admin') returning id, name`,
  );
  return row as { id: string; name: string };
}

describe("/activity", () => {
  it("answers 404 to a client user, whatever it asks for", async () => {
    current = signedIn({ kind: "client", userId: randomUUID(), clientId: randomUUID() });
    await event({ level: "error", code: "models.call_failed" });
    await expect(activity()).rejects.toThrow("not-found");
    await expect(activity({ tab: "changes", actor: admin.id })).rejects.toThrow("not-found");
  });

  it("lists events with their label, client by name and linked subject, and filters them", async () => {
    current = signedIn(admin.scope);
    const lumbre = await createClient(admin.scope, { name: "Lumbre Norte" });
    const bot = randomUUID();
    await event({ level: "error", code: "models.call_failed", clientId: lumbre.id, subjectType: "bot", subjectId: bot, data: { step: 2 } });
    await event({ level: "warn", code: "knowledge.search_degraded" });

    const all = await activity();
    for (const text of ["Model call failed", "models.call_failed", "Lumbre Norte", `href="/bots/${bot}"`, "step=2", "Knowledge search degraded", "2 events"]) {
      expect(all).toContain(text);
    }
    const errors = await activity({ level: "error" });
    expect(errors).toContain("Model call failed");
    expect(errors).not.toContain("Knowledge search degraded");
    expect(await activity({ core: "knowledge" })).not.toContain("Model call failed");
    expect(await activity({ client: lumbre.id })).not.toContain("Knowledge search degraded");
    expect(await activity({ level: "error", core: "knowledge" })).toContain("No event matches the filters.");
    // A day with nothing in it, and a cursor nobody issued, still answer a page.
    expect(await activity({ from: "2001-01-01", to: "2001-01-02" })).toContain("No event matches the filters.");
    expect(await activity({ cursor: "nonsense" })).toContain("Model call failed");
  });

  it("lists changes with the actor's name, «System» and a deleted user, and filters by actor", async () => {
    const { id } = admin;
    current = signedIn(admin.scope);
    const client = await createClient(admin.scope, { name: "Lumbre Sur" });
    // Creating the client wrote its own entry: the test counts only the three it adds.
    await getDb().execute(sql`delete from plt_audit_log`);
    const gone = randomUUID();
    const bot = { type: "bot", id: randomUUID(), clientId: client.id };
    await audit({ type: "admin", id }, bot, { action: "bot.pause", fields: ["status"] });
    await audit({ type: "system", id: "leads" }, { type: "lead", id: randomUUID() }, { action: "leads.capture", fields: ["email"] });
    await audit({ type: "user", id: gone }, bot, { action: "bot.resume" });

    const all = await activity({ tab: "changes" });
    for (const text of [admin.name, "Bot paused", "bot.pause", "System", "Deleted user", gone, "Lumbre Sur", "3 changes", `href="/bots/${bot.id}"`]) {
      expect(all).toContain(text);
    }
    expect(all).toContain(`actor=${id}`);

    const mine = await activity({ tab: "changes", actor: id });
    expect(mine).toContain(`Actor: ${admin.name}`);
    expect(mine).toContain("1 change");
    expect(mine).not.toContain("Contact captured");
    expect(await activity({ tab: "changes", actorType: "system" })).not.toContain("Bot paused");
    expect(await activity({ tab: "changes", subject: "lead" })).toContain("Contact captured");
  });
});

describe("the admin's home", () => {
  it("shows the errors of the last 24 hours with a link to the events of that level, and nothing without errors", async () => {
    current = signedIn(admin.scope);
    expect(await clients()).not.toContain("last 24 h");

    await event({ level: "error", code: "models.call_failed" });
    await event({ level: "error", code: "privacy.purge_failed" });
    await event({ level: "warn", code: "tools.call_slow" });
    await getDb().execute(sql`insert into plt_events (at, level, code) values (now() - interval '2 days', 'error', 'models.call_failed')`);
    const home = await clients();
    expect(home).toContain("2 errors in the last 24 h.");
    expect(home).toContain('href="/activity?level=error"');
  });
});