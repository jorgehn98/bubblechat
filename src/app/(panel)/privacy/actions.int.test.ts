import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { privacyAction, type PrivacyState } from "./actions";
import { admin, asClient, conversation, person, post, signedIn } from "./_test-kit";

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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const search = (kind: string, value: string, previous: PrivacyState = {}) => privacyAction(previous, post([["intent", "search"], ["kind", kind], ["value", value]]));
const erase = (previous: PrivacyState, ids: Array<[string, string]>, word = "BORRAR") =>
  privacyAction(previous, post([["intent", "erase"], ...ids, ["confirm", word]]));
const count = async (table: "led_leads" | "cnv_conversations", id: string) =>
  ((await getDb().execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)} where id = ${id}`))[0] as { n: number }).n;

describe("privacyAction: search", () => {
  it("lists the lead and the conversations of an email with names, dates, reasons and where to check each", async () => {
    const email = `ana.${randomUUID().slice(0, 8)}@example.test`;
    const p = await person(email);
    const state = await search("email", email);

    expect(state.values).toEqual({ kind: "email", value: email });
    expect(state.results?.truncated).toBe(false);
    expect(state.results?.leads).toMatchObject([{ id: p.leadId, href: `/contacts/${p.leadId}`, reasons: ["El email está en sus mensajes o en el contacto", "Captado en una conversación que coincide"] }]);
    const byId = Object.fromEntries((state.results?.conversations ?? []).map((row) => [row.id, row]));
    expect(Object.keys(byId).toSorted()).toEqual([p.conversationId, p.mention].toSorted());
    expect(byId[p.mention]).toMatchObject({ href: `/conversations/${p.mention}`, reasons: ["El email está en sus mensajes o en el contacto"] });
    // Names, not ids, and a date as text.
    for (const row of [...(state.results?.leads ?? []), ...(state.results?.conversations ?? [])]) {
      expect(row.bot).toMatch(/^Bot /);
      expect(row.client).toMatch(/^Client /);
      expect(row.date).toMatch(/\d/);
    }
  });

  it("finds by phone and by conversation id, and finds nothing for an unknown value without failing", async () => {
    const p = await person(`phone.${randomUUID().slice(0, 8)}@example.test`);
    expect((await search("phone", "+34 600 111 222")).results?.leads.map((row) => row.id)).toContain(p.leadId);
    const byId = await search("conversationId", p.conversationId);
    expect(byId.results?.conversations.map((row) => row.id)).toEqual([p.conversationId]);
    expect(byId.results?.leads.map((row) => row.id)).toEqual([p.leadId]);
    expect(await search("email", `nobody.${randomUUID()}@example.test`)).toMatchObject({ results: { leads: [], conversations: [], truncated: false } });
  });

  it("answers a value that is empty or that the search refuses with a message under the field, and runs nothing", async () => {
    expect((await search("email", "  ")).errors?.value).toBe("Rellena este campo.");
    expect((await search("email", "not-an-email")).errors?.value).toBe("Escribe un email completo, como nombre@ejemplo.com.");
    expect((await search("phone", "12 34")).errors?.value).toBe("Escribe al menos 7 dígitos del teléfono, con el prefijo del país si lo tiene.");
    expect((await search("conversationId", "nope")).errors?.value).toContain("uuid");
    const refused = await search("phone", "12 34");
    expect(refused.results).toBeUndefined();
    // What was typed comes back, for the form to show it again.
    expect(refused.values).toEqual({ kind: "phone", value: "12 34" });
  });

  it("keeps the value out of the audit log and of the logs, and records only the kind searched", async () => {
    const email = `secret.${randomUUID().slice(0, 8)}@example.test`;
    await person(email);
    const [{ last }] = (await getDb().execute<{ last: number }>(sql`select coalesce(max(id), 0)::int as last from plt_audit_log`)) as unknown as [{ last: number }];
    const logged = vi.spyOn(console, "error");
    const warned = vi.spyOn(console, "warn");
    const info = vi.spyOn(console, "log");
    try {
      await search("email", email);
      await search("phone", "+34 600 111 222");
      expect(JSON.stringify([logged.mock.calls, warned.mock.calls, info.mock.calls])).not.toContain(email);
    } finally {
      logged.mockRestore();
      warned.mockRestore();
      info.mockRestore();
    }
    const audit = await getDb().execute<{ row: string }>(sql`select to_jsonb(a)::text as row from plt_audit_log a where action = 'privacy.search' and id > ${last}`);
    expect(audit.map((entry) => JSON.parse(entry.row).fields)).toEqual([["email"], ["phone"]]);
    expect(audit.map((entry) => entry.row).join()).not.toContain(email);
  });

  it("answers a client user with the 404 of an admin page, and someone not signed in with the sign-in page", async () => {
    const p = await person(`c.${randomUUID().slice(0, 8)}@example.test`);
    current = signedIn(asClient(p.clientId));
    await expect(search("email", "a@example.test")).rejects.toThrow("not-found");
    await expect(erase({}, [["leadIds", p.leadId]])).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(search("email", "a@example.test")).rejects.toThrow("redirect:/login");
    expect(await count("led_leads", p.leadId)).toBe(1);
  });
});

describe("privacyAction: erase", () => {
  it("erases what was ticked once the word is typed, and reports the counts and what stays outside", async () => {
    const email = `erase.${randomUUID().slice(0, 8)}@example.test`;
    const p = await person(email);
    await getDb().execute(sql`update led_leads set delivery = 'delivered', delivered_revision = 1, delivered_at = '2026-05-01T10:00:00Z' where id = ${p.leadId}`);
    const other = await person(`other.${randomUUID().slice(0, 8)}@example.test`);
    const found = await search("email", email);

    const state = await erase(found, [["leadIds", p.leadId], ["conversationIds", p.conversationId], ["conversationIds", p.mention]]);
    expect(state.formError).toBeUndefined();
    expect(state.results).toBeUndefined();
    expect(state.report?.erased).toEqual({ leads: 1, conversations: 2 });
    expect(state.report?.delivered).toContain("2026");
    expect(state.report?.external).toBe("");
    expect(await count("led_leads", p.leadId)).toBe(0);
    expect(await count("cnv_conversations", p.mention)).toBe(0);
    expect(await count("led_leads", other.leadId)).toBe(1);
    expect(await privacyAction(state, post([["intent", "reset"]]))).toEqual({});
  });

  it("refuses the wrong word, an empty selection and a malformed id, keeps the candidates on screen and deletes nothing", async () => {
    const email = `keep.${randomUUID().slice(0, 8)}@example.test`;
    const p = await person(email);
    const found = await search("email", email);
    const cases: Array<[Array<[string, string]>, string, string]> = [
      [[["leadIds", p.leadId]], "borrar", "No se ha borrado nada: la palabra de confirmación no coincide."],
      [[["leadIds", p.leadId]], "", "No se ha borrado nada: la palabra de confirmación no coincide."],
      [[], "BORRAR", "No se ha borrado nada: selecciona al menos un contacto o una conversación."],
      [[["leadIds", "not-an-id"]], "BORRAR", "No se ha borrado nada: selecciona al menos un contacto o una conversación."],
      [Array.from({ length: 201 }, (): [string, string] => ["leadIds", randomUUID()]), "BORRAR", "No se ha borrado nada: selecciona al menos un contacto o una conversación."],
    ];
    for (const [ids, word, message] of cases) {
      const state = await erase(found, ids, word);
      expect(state.formError).toBe(message);
      // The same candidates of the same search, which the screen keys its selection on.
      expect(state.results).toEqual(found.results);
      expect(state.searchId).toBe(found.searchId);
      expect(found.searchId).toMatch(/^[0-9a-f-]{36}$/);
      expect(state.report).toBeUndefined();
    }
    expect(await count("led_leads", p.leadId)).toBe(1);
    expect(await count("cnv_conversations", p.mention)).toBe(1);
  });

  it("can erase a conversation that has no lead, and nothing else", async () => {
    const p = await person(`solo.${randomUUID().slice(0, 8)}@example.test`);
    const lone = await conversation(p, "solo texto");
    const state = await erase({}, [["conversationIds", lone]]);
    expect(state.report?.erased).toEqual({ leads: 0, conversations: 1 });
    expect(await count("cnv_conversations", p.mention)).toBe(1);
    expect(await count("led_leads", p.leadId)).toBe(1);
  });
});
