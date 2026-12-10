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
/** A "key: value" pair of a row's data, as the template renders it. */
const pair = (key: string, value: string) => new RegExp(`${key}: <span[^>]*>${value}</span>`);
const addEvents = (n: number) =>
  getDb().execute(sql`insert into plt_events (level, code, data) select 'info', 'widget.opened', '{}'::jsonb from generate_series(1, ${n}::int)`);
const clients = async () => renderToStaticMarkup(await ClientsPage({ searchParams: Promise.resolve({}) }));

async function insertAdmin(name: string): Promise<{ id: string; name: string }> {
  const [row] = await getDb().execute<{ id: string; name: string }>(
    sql`insert into acc_user (name, email, role) values (${name}, ${`${randomUUID()}@example.test`}, 'admin') returning id, name`,
  );
  return row as { id: string; name: string };
}

describe("/activity", () => {
  it("stops counting at 10 000 and says there are more", async () => {
    current = signedIn(admin.scope);
    await addEvents(10_000);
    expect(await activity()).toContain("25 on this page · 10,000 in total");
    await addEvents(1);
    expect(await activity()).toContain("25 on this page · more than 10,000 in total");
  });

  it("answers 404 to a client user, whatever it asks for", async () => {
    current = signedIn({ kind: "client", userId: randomUUID(), clientId: randomUUID() });
    await event({ level: "error", code: "models.call_failed" });
    await expect(activity()).rejects.toThrow("not-found");
    await expect(activity({ tab: "changes", actor: admin.id })).rejects.toThrow("not-found");
  });

  it("lists events with their label, client by name and linked subject, and filters them", async () => {
    current = signedIn(admin.scope);
    const alameda = await createClient(admin.scope, { name: "Ciclos Alameda" });
    const bot = randomUUID();
    await event({ level: "error", code: "models.call_failed", clientId: alameda.id, subjectType: "bot", subjectId: bot, data: { step: 2 } });
    await event({ level: "warn", code: "knowledge.search_degraded" });

    const all = await activity();
    for (const text of ["Model call failed", "models.call_failed", "Ciclos Alameda", `href="/bots/${bot}"`, "Knowledge search degraded", "2 on this page · 2 in total"]) {
      expect(all).toContain(text);
    }
    expect(all).toMatch(pair("step", "2"));
    const errors = await activity({ level: "error" });
    expect(errors).toContain("Model call failed");
    expect(errors).not.toContain("Knowledge search degraded");
    expect(await activity({ core: "knowledge" })).not.toContain("Model call failed");
    expect(await activity({ client: alameda.id })).not.toContain("Knowledge search degraded");
    // The default tab needs no hidden tab, and no actor filter belongs to it.
    expect(all).not.toContain('name="tab"');
    expect(all).not.toContain('name="actor"');
    expect(await activity({ level: "error", core: "knowledge" })).toContain("No event matches these filters.");
    // A day with nothing in it, and a cursor nobody issued, still answer a page.
    expect(await activity({ from: "2001-01-01", to: "2001-01-02" })).toContain("No event matches these filters.");
    expect(await activity({ cursor: "nonsense" })).toContain("Model call failed");
  });

  it("counts a day to its last minute, in UTC: an event at 23:30 is in \"to\" that day and not in the day before", async () => {
    current = signedIn(admin.scope);
    await getDb().execute(sql`insert into plt_events (at, level, code) values ('2026-11-05T23:30:00Z', 'warn', 'tools.call_slow')`);
    expect(await activity({ to: "2026-11-05" })).toContain("Slow tool call");
    expect(await activity({ from: "2026-11-05", to: "2026-11-05" })).toContain("Slow tool call");
    expect(await activity({ to: "2026-11-04" })).not.toContain("Slow tool call");
    expect(await activity({ from: "2026-11-06" })).not.toContain("Slow tool call");
  });

  it("pages through 26 events by cursor, and starts again when a cursor leaves no rows", async () => {
    current = signedIn(admin.scope);
    // row_00 is the oldest, so it is the one that falls to the second page.
    await getDb().execute(
      sql`insert into plt_events (at, level, code, data)
          select now() - make_interval(mins => 30 - n), 'info', 'tools.call_slow', jsonb_build_object('row', 'row_' || lpad(n::text, 2, '0'))
          from generate_series(0, 25) n`,
    );
    const first = await activity();
    expect(first).toMatch(pair("row", "row_25"));
    expect(first).toMatch(pair("row", "row_01"));
    expect(first).not.toMatch(pair("row", "row_00"));
    expect(first).toContain("25 on this page · 26 in total");
    const cursor = /href="\/activity\?cursor=([^"&]+)"/.exec(first)?.[1];
    expect(cursor).toBeDefined();

    const second = await activity({ cursor: cursor as string });
    expect(second).toMatch(pair("row", "row_00"));
    expect(second).not.toMatch(pair("row", "row_01"));
    expect(second).toContain("1 on this page · 26 in total");

    // A cursor older than every row: the page starts again instead of showing nothing and no way out.
    const past = Buffer.from(JSON.stringify(["2001-01-01T00:00:00.000000Z", 1, ""])).toString("base64url");
    const restarted = await activity({ cursor: past });
    expect(restarted).toMatch(pair("row", "row_25"));
    expect(restarted).not.toContain("No event matches");
  });

  it("lists changes with the actor's name, «System» and a deleted user, and filters by actor", async () => {
    const { id } = admin;
    current = signedIn(admin.scope);
    const client = await createClient(admin.scope, { name: "Ciclos Sur" });
    // Creating the client wrote its own entry: the test counts only the three it adds.
    await getDb().execute(sql`delete from plt_audit_log`);
    const gone = randomUUID();
    const bot = { type: "bot", id: randomUUID(), clientId: client.id };
    await audit({ type: "admin", id }, bot, { action: "bot.pause", fields: ["status"] });
    await audit({ type: "system", id: "leads" }, { type: "lead", id: randomUUID() }, { action: "leads.capture", fields: ["email"] });
    await audit({ type: "user", id: gone }, bot, { action: "bot.resume" });

    const all = await activity({ tab: "changes" });
    for (const text of [admin.name, "Bot paused", "bot.pause", "System (jobs)", "Deleted user", gone, "3 in total", `href="/bots/${bot.id}"`]) {
      expect(all).toContain(text);
    }
    expect(all).toContain(`actor=${id}`);

    const mine = await activity({ tab: "changes", actor: id });
    expect(mine).toContain(`Actor: ${admin.name}`);
    // The form keeps the tab and the actor filter, which have no control of their own.
    expect(mine).toContain('<input type="hidden" name="tab" value="changes"/>');
    expect(mine).toContain(`<input type="hidden" name="actor" value="${id}"/>`);
    expect(mine).toContain("1 on this page · 1 in total");
    expect(mine).not.toContain("Contact captured");
    expect(await activity({ tab: "changes", actorType: "system" })).not.toContain("Bot paused");
    expect(await activity({ tab: "changes", subjectType: "lead" })).toContain("Contact captured");
  });
});

describe("a change of the internal hosts", () => {
  it("lists which hosts were added and removed under the fields", async () => {
    current = signedIn(admin.scope);
    await getDb().execute(sql`delete from plt_audit_log`);
    await audit(
      { type: "admin", id: admin.id },
      { type: "instance.settings", id: "1" },
      { action: "instance.settings_update", fields: ["internalHosts"], hostsAdded: ["n8n_app", "fd00::1"], hostsRemoved: ["10.0.0.5"] },
    );
    // React splits adjacent texts with comments: they are not part of what is read.
    const html = (await activity({ tab: "changes" })).replaceAll("<!-- -->", "").replaceAll(/<[^>]+>/g, "");
    expect(html).toContain("Hosts added: n8n_app, fd00::1");
    expect(html).toContain("Hosts removed: 10.0.0.5");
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
    expect(home).toContain("2 errors in the last 24 h");
    // The link starts at the UTC day of 24 hours ago, as the activity's filter counts: not every error ever recorded.
    const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    expect(home).toContain(`href="/activity?level=error&amp;from=${since}"`);
  });
});