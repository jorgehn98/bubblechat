import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createAlertKey, ingestAlert, purgeExpired as purgeAlerts } from "@/cores/alerts";
import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { purgeExpired as purgeConversations, setRetention as setConversationRetention } from "@/cores/conversations";
import { captureLead, defineForm, purgeExpired as purgeLeads, setRetention as setLeadRetention } from "@/cores/leads";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ModelsStoreError } from "@/cores/models";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { deleteConversation, eraseSubject, exportSubject, findSubject, purgeDue, purgeDueJob } from ".";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const db = () => getDb();

// The purges are global: every test starts without expired rows, so the counts of purgeDue are only its own.
const flush = async () => {
  while ((await purgeConversations({ limit: 500 })).deleted > 0);
  while ((await purgeLeads({ limit: 500 })).deleted > 0);
  while ((await purgeAlerts({ limit: 500 })).deleted > 0);
};
beforeAll(() => runMigrations(url));
beforeEach(flush);
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);

async function seedBot() {
  const clientId = (await createClient(admin, { name: `Privacy ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
  await defineForm(admin, botId, {
    enabled: true,
    fields: [
      { key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true },
      { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
    ],
  });
  return { clientId, botId, appearanceId };
}
type Bot = Awaited<ReturnType<typeof seedBot>>;

type Turn = ["user" | "assistant", string];

/** A conversation of the bot with its messages; `minutesAgo` places the last one; no turns is a session that never got a message. */
async function conversation(bot: Bot, turns: Turn[], { minutesAgo = 1 }: { minutesAgo?: number } = {}): Promise<string> {
  const rows = await db().execute<{ id: string }>(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
    values (${bot.clientId}, ${bot.botId}, ${bot.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es', now() + interval '1 day',
      ${turns.length === 0 ? sql`null` : sql`now() - make_interval(mins => ${minutesAgo})`})
    returning id`);
  const id = (rows[0] as { id: string }).id;
  for (const [role, text] of turns) await db().execute(sql`insert into cnv_messages (conversation_id, role, text) values (${id}, ${role}, ${text})`);
  return id;
}

async function toolCall(conversationId: string, name: string, input: unknown = null, code: string | null = null): Promise<void> {
  await db().execute(sql`
    insert into cnv_tool_calls (conversation_id, turn_id, name, status, code, duration_ms, input, result_count)
    values (${conversationId}, ${randomUUID()}, ${name}, ${code === null ? "ok" : "error"}, ${code}, 7, ${input === null ? null : JSON.stringify(input)}::jsonb, 2)`);
}

/** A model call of the conversation with a known cost. */
async function modelCall(bot: Bot, conversationId: string, costUsd: string): Promise<string> {
  const rows = await db().execute<{ id: string }>(sql`
    insert into mdl_calls (turn_id, step, client_id, bot_id, conversation_id, purpose, key_mode, model_requested, outcome, cost_state, cost_usd, input_tokens, output_tokens)
    values (${randomUUID()}, 0, ${bot.clientId}, ${bot.botId}, ${conversationId}, 'chat', 'instance', 'openai/gpt-5.5', 'completed', 'known', ${costUsd}, 100, 20)
    returning id`);
  return (rows[0] as { id: string }).id;
}

/** An analysis of the conversation, written straight to the table with a summary that is a unique text. */
async function analysis(bot: Bot, conversationId: string, summary: string): Promise<void> {
  await db().execute(sql`
    insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, status, summary_es, summary_en, intent, sentiment, resolution, model)
    values (${conversationId}, ${bot.clientId}, ${bot.botId}, ${bot.appearanceId}, now(), 'done', ${summary}, ${summary}, 'price', 'neutral', 'resolved', 'vendor/model')`);
}
const analysesOf = async (ids: string[]) =>
  ((await db().execute<{ total: number }>(sql`select count(*)::int as total from ana_analyses where conversation_id = any(${sql.raw(`array['${ids.join("','")}']::uuid[]`)})`))[0] as { total: number }).total;

/** A lead through the core, in its conversation; `delivered` marks it as accepted by the webhook at that time. */
async function lead(bot: Bot, conversationId: string, fields: Record<string, string>, delivered?: string): Promise<string> {
  await captureLead({ botId: bot.botId, conversationId, appearanceId: bot.appearanceId, language: "es", fields });
  const rows = await db().execute<{ id: string }>(sql`select id from led_leads where conversation_id = ${conversationId}`);
  const id = (rows[0] as { id: string }).id;
  if (delivered) await db().execute(sql`update led_leads set delivery = 'delivered', delivered_revision = 1, delivered_at = ${delivered}::timestamptz where id = ${id}`);
  return id;
}

/** A lead that outlived its conversation (LED-D2): captured while it existed, which then went. */
async function leadWithoutConversation(bot: Bot, fields: Record<string, string>): Promise<string> {
  const gone = await conversation(bot, []);
  const id = await lead(bot, gone, fields);
  await db().execute(sql`delete from cnv_conversations where id = ${gone}`);
  return id;
}

const count = async (table: "cnv_conversations" | "led_leads" | "alr_alerts", ids: string[]) =>
  ((await db().execute<{ total: number }>(sql`select count(*)::int as total from ${sql.identifier(table)} where id = any(${sql.raw(`array['${ids.join("','")}']::uuid[]`)})`))[0] as { total: number }).total;
const pointerOf = async (callId: string) => ((await db().execute<{ conversation_id: string | null }>(sql`select conversation_id from mdl_calls where id = ${callId}`))[0] as { conversation_id: string | null }).conversation_id;
const errorOf = (run: () => Promise<unknown>) => run().then(() => undefined, (error: unknown) => error);

/** Everything the registers that must carry no personal data hold, as one text. (Jobs carry ids by construction: platform/jobs refuses any other payload.) */
async function registers(): Promise<string> {
  const [events, audit] = await Promise.all([
    db().execute(sql`select to_jsonb(e)::text as row from plt_events e`),
    db().execute(sql`select to_jsonb(a)::text as row from plt_audit_log a`),
  ]);
  return [...events, ...audit].map((row) => String(row.row)).join("\n");
}

/** The export as a client of the route handler reads it: JSON, with dates as text. */
interface ExportedJson {
  format: number;
  exportedAt: string;
  leads: Array<{ id: string; fields: Record<string, string>; delivery: string; deliveredAt: string | null; timeSavedMinutes: number | null }>;
  conversations: Array<{
    conversation: { id: string };
    messages: Array<{ role: string; text: string }>;
    toolCalls: Array<{ name: string; input: unknown; resultCount: number | null; timeSavedMinutes: number | null }>;
  }>;
  external: unknown;
}

const searches = async () => ((await db().execute<{ n: number }>(sql`select count(*)::int as n from plt_audit_log where action = 'privacy.search'`))[0] as { n: number }).n;

describe("findSubject", () => {
  it("lists the leads and conversations of an email once each, with why they matched, and audits the key and not the value", async () => {
    const bot = await seedBot();
    const email = `marta.${tag()}@Example.com`;
    const withLead = await conversation(bot, [["user", "quiero un presupuesto"], ["assistant", "claro"]]);
    const leadId = await lead(bot, withLead, { email });
    const textOnly = await conversation(bot, [["user", `mi correo es ${email.toLowerCase()}`]], { minutesAgo: 5 });
    const both = await conversation(bot, [["user", `escríbeme a ${email}`]], { minutesAgo: 9 });
    const bothLead = await lead(bot, both, { email: email.toUpperCase() });
    await conversation(bot, [["user", "otra persona"]]);

    const found = await findSubject(admin, { email });
    expect(found.truncated).toBe(false);
    // The lead of the first conversation matched by its email only; the other also by where it was captured, whose text has the email.
    expect(Object.fromEntries(found.leads.map((l) => [l.id, l.reasons]))).toEqual({ [leadId]: ["email"], [bothLead]: ["email", "conversation"] });
    expect(found.leads).toHaveLength(2);
    const reasons = Object.fromEntries(found.conversations.map((c) => [c.id, c.reasons]));
    expect(reasons[withLead]).toEqual(["lead"]);
    expect(reasons[textOnly]).toEqual(["email"]);
    expect(reasons[both]).toEqual(["email", "lead"]);
    expect(found.conversations).toHaveLength(3);
    expect(found.conversations.every((c) => c.clientId === bot.clientId && c.botId === bot.botId)).toBe(true);
    expect(found.leads.every((l) => l.clientId === bot.clientId && l.botId === bot.botId)).toBe(true);

    const entries = await db().execute<{ subject_type: string; subject_id: string; fields: string[]; client_id: string | null }>(
      sql`select subject_type, subject_id, fields, client_id from plt_audit_log where action = 'privacy.search' and actor_id = ${admin.userId}`,
    );
    expect(entries.at(-1)).toMatchObject({ subject_type: "privacy_request", fields: ["email"], client_id: null });
    expect(entries.at(-1)?.subject_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await registers()).not.toContain(email.toLowerCase());
  });

  it("finds by phone in the leads and in the text, and by conversation id with its lead", async () => {
    const bot = await seedBot();
    const digits = `6${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const phone = `+34${digits}`;
    const leadConversation = await conversation(bot, [["user", "hola"]]);
    const leadId = await lead(bot, leadConversation, { email: `p.${tag()}@example.com`, phone });
    const textOnly = await conversation(bot, [["user", `mi número: +34 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`]], { minutesAgo: 3 });

    const byPhone = await findSubject(admin, { phone: `+34 ${digits.slice(0, 3)} ${digits.slice(3)}` });
    expect(byPhone.leads.map((l) => [l.id, l.reasons])).toEqual([[leadId, ["phone"]]]);
    expect(Object.fromEntries(byPhone.conversations.map((c) => [c.id, c.reasons]))).toEqual({ [leadConversation]: ["lead"], [textOnly]: ["phone"] });

    const byId = await findSubject(admin, { conversationId: leadConversation });
    expect(byId.leads.map((l) => [l.id, l.reasons])).toEqual([[leadId, ["conversation"]]]);
    expect(byId.conversations.map((c) => [c.id, c.reasons])).toEqual([[leadConversation, ["id", "lead"]]]);
  });

  it("lists a lead whose conversation is gone, and nothing for what does not exist", async () => {
    const bot = await seedBot();
    const email = `gone.${tag()}@example.com`;
    const leadId = await leadWithoutConversation(bot, { email });
    const found = await findSubject(admin, { email });
    expect(found.leads.map((l) => l.id)).toEqual([leadId]);
    expect(found.conversations).toEqual([]);
    expect(await findSubject(admin, { conversationId: randomUUID() })).toEqual({ leads: [], conversations: [], truncated: false });
  });

  it("finds a lead by the id of its conversation when the conversation is gone", async () => {
    const bot = await seedBot();
    const leadId = await leadWithoutConversation(bot, { email: `goneid.${tag()}@example.com` });
    const [row] = await db().execute<{ conversation_id: string }>(sql`select conversation_id from led_leads where id = ${leadId}`);
    const found = await findSubject(admin, { conversationId: (row as { conversation_id: string }).conversation_id });
    expect(found.leads.map((l) => [l.id, l.reasons])).toEqual([[leadId, ["conversation"]]]);
    expect(found.conversations).toEqual([]);
  });

  it("refuses an empty query or a bad key, and every call for a client scope", async () => {
    const bot = await seedBot();
    const as = asClient(bot.clientId);
    expect(await errorOf(() => findSubject(admin, {} as never))).toBeInstanceOf(InvalidInputError);
    expect(await errorOf(() => findSubject(admin, { email: "a@b.com", phone: "123" } as never))).toBeInstanceOf(InvalidInputError);
    expect(await errorOf(() => findSubject(admin, { phone: "123" }))).toBeInstanceOf(InvalidInputError);
    expect(await errorOf(() => findSubject(as, { email: "a@example.com" }))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(() => exportSubject(as, { leadIds: [], conversationIds: [] }))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(() => eraseSubject(as, { leadIds: [], conversationIds: [] }))).toBeInstanceOf(ForbiddenError);
  });

  it("refuses what the cores would refuse before auditing the search, so a refused search leaves no entry", async () => {
    const before = await searches();
    const refused: Array<Parameters<typeof findSubject>[1]> = [{ email: "ana\0@example.com" }, { phone: "600123456\0" }, { email: "ana" }, { email: "a@" }, { email: "x".repeat(255) + "@a.b" }, { phone: "123456" }, { phone: "1".repeat(21) }, { conversationId: "nope" }, { email: "ana@example.com", phone: "123456789" } as never];
    for (const query of refused) expect(await errorOf(() => findSubject(admin, query))).toBeInstanceOf(InvalidInputError);
    expect(await searches()).toBe(before);
    await findSubject(admin, { email: "  nobody@example.com " });
    expect(await searches()).toBe(before + 1);
  });
});

describe("exportSubject", () => {
  it("returns the leads and conversations as JSON with the external part, no tool output, and audits each subject", async () => {
    const bot = await seedBot();
    const email = `ana.${tag()}@example.com`;
    // Unique texts: a generic word could be in the registers for another reason.
    const [reply, ask] = [`respuesta-${tag()}`, `consulta-${tag()}`];
    const first = await conversation(bot, [["user", `soy ${email}`], ["assistant", reply]]);
    await toolCall(first, "search_knowledge", { query: "envíos" });
    await toolCall(first, "stock_check", { fields: ["sku"] });
    const leadId = await lead(bot, first, { email, phone: "+34600111222" }, "2026-05-01T10:00:00Z");
    const second = await conversation(bot, [["user", ask]], { minutesAgo: 30 });
    const notDelivered = await lead(bot, second, { email });

    await db().execute(sql`update cnv_tool_calls set time_saved_minutes = 5 where conversation_id = ${first} and name = 'stock_check'`);
    await db().execute(sql`update led_leads set time_saved_minutes = 7 where id = ${leadId}`);

    const exported = await exportSubject(admin, { leadIds: [leadId, notDelivered, randomUUID()], conversationIds: [first, second, randomUUID()] });
    const json = JSON.parse(JSON.stringify(exported)) as ExportedJson;

    expect(Object.keys(json).toSorted()).toEqual(["analyses", "conversations", "exportedAt", "external", "format", "leads"]);
    expect(json.format).toBe(1);
    expect(new Date(json.exportedAt as string).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(json.leads.map((l) => l.id).toSorted()).toEqual([leadId, notDelivered].toSorted());
    expect(json.leads.find((l) => l.id === leadId)).toMatchObject({ fields: { email, phone: "+34600111222" }, delivery: "delivered", deliveredAt: "2026-05-01T10:00:00.000Z" });
    const exportedFirst = json.conversations.find((c) => c.conversation.id === first);
    expect(exportedFirst?.messages.map((m) => [m.role, m.text])).toEqual([["user", `soy ${email}`], ["assistant", reply]]);
    expect(exportedFirst?.toolCalls.map((c) => [c.name, c.input, c.resultCount, c.timeSavedMinutes])).toEqual([
      ["search_knowledge", { query: "envíos" }, 2, null],
      ["stock_check", { fields: ["sku"] }, 2, 5],
    ]);
    expect([leadId, notDelivered].map((id) => json.leads.find((l) => l.id === id)?.timeSavedMinutes)).toEqual([7, null]);
    expect(JSON.stringify(json)).not.toMatch(/output|tokenHash|token_hash/);
    expect(json.external).toEqual({
      deliveredLeads: [{ leadId, deliveredAt: "2026-05-01T10:00:00.000Z" }],
      externalToolCalls: [{ conversationId: first, name: "stock_check", at: expect.any(String) }],
    });

    const audited = await db().execute<{ subject_type: string; subject_id: string; client_id: string }>(
      sql`select subject_type, subject_id, client_id from plt_audit_log where action = 'privacy.export' and client_id = ${bot.clientId} order by subject_id`,
    );
    expect(audited.map((row) => [row.subject_type, row.subject_id, row.client_id]).toSorted()).toEqual(
      [["lead", leadId], ["lead", notDelivered], ["conversation", first], ["conversation", second]].map(([type, id]) => [type, id, bot.clientId]).toSorted(),
    );
    const registered = await registers();
    for (const secret of [email, reply, ask, "+34600111222"]) expect(registered).not.toContain(secret);
  });

  it("does not count as sent outside a call that never left, in the export or in the erasure's report", async () => {
    const bot = await seedBot();
    const id = await conversation(bot, [["user", "hola"]]);
    // Stopped before any request: by the agent, by tools or by the outbound checks.
    const stayed = ["notice_required", "rate_limited", "call_limit", "not_retried", "not_found", "unavailable", "invalid_input", "secret_unreadable", "invalid_url", "invalid_request", "blocked_address", "dns_failed"];
    // These reached the receiver, or may have: a redirect is its answer to a request it got.
    const left = ["timeout", "cancelled", "network", "http_500", "redirect_refused", "response_too_large", "tool_reported_error", "tool_failed", "aborted", "internal", "mcp_error", "mcp_protocol"];
    for (const code of stayed) await toolCall(id, `stayed_${code}`, null, code);
    for (const code of left) await toolCall(id, `left_${code}`, null, code);
    await toolCall(id, "left_ok");
    const expected = [...left.map((code) => `left_${code}`), "left_ok"];

    const exported = await exportSubject(admin, { leadIds: [], conversationIds: [id] });
    expect(names(exported.external.externalToolCalls)).toEqual(expected);
    // The conversation's own log keeps every call.
    expect(exported.conversations[0]?.toolCalls).toHaveLength(stayed.length + expected.length);
    expect(names((await eraseSubject(admin, { leadIds: [], conversationIds: [id] })).outside.externalToolCalls)).toEqual(expected);
  });

  it("includes the analyses of the conversations it exports, and only theirs", async () => {
    const bot = await seedBot();
    const [asked, other] = [await conversation(bot, [["user", "hola"], ["assistant", "hola"]]), await conversation(bot, [["user", "adiós"], ["assistant", "adiós"]])];
    const summary = `resumen-${tag()}`;
    await analysis(bot, asked, summary);
    await analysis(bot, other, `otro-${tag()}`);
    const exported = JSON.parse(JSON.stringify(await exportSubject(admin, { leadIds: [], conversationIds: [asked] }))) as { analyses: Array<{ conversationId: string; summaryEs: string; clientId: string }> };
    expect(exported.analyses).toEqual([expect.objectContaining({ conversationId: asked, summaryEs: summary, clientId: bot.clientId })]);
    expect(await registers()).not.toContain(summary);
  });

  it("returns an empty export for nothing, and refuses malformed ids", async () => {
    const empty = await exportSubject(admin, { leadIds: [], conversationIds: [] });
    expect(empty).toMatchObject({ format: 1, leads: [], conversations: [], analyses: [], external: { deliveredLeads: [], externalToolCalls: [] } });
    expect(await errorOf(() => exportSubject(admin, { leadIds: ["nope"], conversationIds: [] }))).toBeInstanceOf(InvalidInputError);
    expect(await errorOf(() => exportSubject(admin, { leadIds: [], conversationIds: Array.from({ length: 201 }, () => randomUUID()) }))).toBeInstanceOf(InvalidInputError);
  });
});

const names = (calls: Array<{ name: string }>) => calls.map((call) => call.name);

async function person() {
  const bot = await seedBot();
  const email = `erase.${tag()}@example.com`;
  const marker = `marca-${tag()}`;
  const withLead = await conversation(bot, [["user", `soy ${email}`], ["assistant", `hola ${marker}`]]);
  await toolCall(withLead, "stock_check", { fields: ["sku"] });
  const leadId = await lead(bot, withLead, { email }, "2026-05-01T10:00:00Z");
  const other = await conversation(bot, [["user", `segunda ${marker}`]], { minutesAgo: 4 });
  const bystander = await conversation(bot, [["user", "otra persona"]]);
  const bystanderLead = await lead(bot, bystander, { email: `bystander.${tag()}@example.com` }, "2026-05-02T10:00:00Z");
  const calls = [await modelCall(bot, withLead, "0.0015"), await modelCall(bot, other, "0.0025"), await modelCall(bot, bystander, "0.01")];
  return { bot, email, marker, withLead, leadId, other, bystander, bystanderLead, calls };
}

describe("eraseSubject", () => {
  it("deletes the leads and conversations, releases the cost pointers keeping the cost, reports what stays outside, and audits each subject", async () => {
    const p = await person();
    const report = await eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] });

    expect(report.erased).toEqual({ leads: 1, conversations: 2 });
    expect(report.outside).toEqual({
      deliveredLeads: [{ leadId: p.leadId, deliveredAt: new Date("2026-05-01T10:00:00Z") }],
      possiblyDeliveredLeads: [],
      externalToolCalls: [{ conversationId: p.withLead, name: "stock_check", at: expect.any(Date) }],
      providers: true,
      analyticsProvider: false,
      backups: true,
      backupDays: 27,
      idRecords: true,
      browserSession: true,
    });
    expect(await count("cnv_conversations", [p.withLead, p.other])).toBe(0);
    expect(await count("led_leads", [p.leadId])).toBe(0);
    // Only the bystander's rows are left, and its cost pointer is untouched.
    expect(await count("cnv_conversations", [p.bystander])).toBe(1);
    expect(await count("led_leads", [p.bystanderLead])).toBe(1);
    expect(await Promise.all(p.calls.map(pointerOf))).toEqual([null, null, p.bystander]);
    const costs = await db().execute<{ cost_usd: string }>(sql`select cost_usd::text from mdl_calls where id = any(${sql.raw(`array['${p.calls.join("','")}']::uuid[]`)}) order by cost_usd`);
    expect(costs.map((row) => Number(row.cost_usd))).toEqual([0.0015, 0.0025, 0.01]);

    const audited = await db().execute<{ subject_type: string; subject_id: string }>(
      sql`select subject_type, subject_id from plt_audit_log where action = 'privacy.erase' and client_id = ${p.bot.clientId}`,
    );
    expect(audited.map((row) => `${row.subject_type}:${row.subject_id}`).toSorted()).toEqual([`lead:${p.leadId}`, `conversation:${p.withLead}`, `conversation:${p.other}`].toSorted());
    const registered = await registers();
    for (const secret of [p.email, p.marker]) expect(registered).not.toContain(secret);
  });

  it("deletes the analyses of the erased conversations and keeps the bystander's, and says the analytics provider got the transcript", async () => {
    const p = await person();
    const summary = `resumen-${tag()}`;
    await analysis(p.bot, p.withLead, summary);
    await analysis(p.bot, p.bystander, `ajeno-${tag()}`);
    const report = await eraseSubject(admin, { leadIds: [], conversationIds: [p.withLead, p.other] });
    expect(report.outside.analyticsProvider).toBe(true);
    expect(await analysesOf([p.withLead])).toBe(0);
    expect(await analysesOf([p.bystander])).toBe(1);
    expect(await registers()).not.toContain(summary);
    // The conversations had no more analyses: nothing for the provider to report on a repeat.
    expect((await eraseSubject(admin, { leadIds: [], conversationIds: [p.withLead, p.other] })).outside.analyticsProvider).toBe(false);
  });

  it("stops before deleting the conversations when the analyses cannot be deleted, and finishes when it is repeated", async () => {
    const p = await person();
    await analysis(p.bot, p.withLead, `resumen-${tag()}`);
    await db().execute(sql.raw(`create function privacy_test_block_analyses() returns trigger language plpgsql as $$ begin raise exception 'cannot forget'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block_analyses before delete on ana_analyses for each row execute function privacy_test_block_analyses()`));
    try {
      expect(await errorOf(() => eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] }))).toBeInstanceOf(Error);
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_block_analyses on ana_analyses"));
      await db().execute(sql.raw("drop function privacy_test_block_analyses()"));
    }
    expect(await count("cnv_conversations", [p.withLead, p.other])).toBe(2);
    expect(await count("led_leads", [p.leadId])).toBe(1);
    expect(await analysesOf([p.withLead])).toBe(1);

    await eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] });
    expect(await count("cnv_conversations", [p.withLead, p.other])).toBe(0);
    expect(await analysesOf([p.withLead])).toBe(0);
  });

  it("is idempotent: asking again erases nothing and does not fail", async () => {
    const p = await person();
    const ids = { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] };
    await eraseSubject(admin, ids);
    const again = await eraseSubject(admin, ids);
    expect(again.erased).toEqual({ leads: 0, conversations: 0 });
    expect(again.outside.deliveredLeads).toEqual([]);
    expect(await count("cnv_conversations", [p.bystander])).toBe(1);
  });

  it("can be repeated after a cut before the leads, which are deleted last, and still reports the delivery", async () => {
    const p = await person();
    // A cut while deleting the conversations: the pointers are already released, the leads are untouched.
    await db().execute(sql.raw(`create function privacy_test_block_conversations() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block before delete on cnv_conversations for each row execute function privacy_test_block_conversations()`));
    try {
      expect(await errorOf(() => eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] }))).toBeInstanceOf(Error);
    } finally {
      await db().execute(sql.raw(`drop trigger privacy_test_block on cnv_conversations`));
      await db().execute(sql.raw(`drop function privacy_test_block_conversations()`));
    }
    expect(await count("led_leads", [p.leadId])).toBe(1);
    expect(await count("cnv_conversations", [p.withLead, p.other])).toBe(2);
    expect(await Promise.all(p.calls.slice(0, 2).map(pointerOf))).toEqual([null, null]);

    const retried = await eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] });
    expect(retried.erased).toEqual({ leads: 1, conversations: 2 });
    expect(retried.outside.deliveredLeads).toEqual([{ leadId: p.leadId, deliveredAt: new Date("2026-05-01T10:00:00Z") }]);
    expect(retried.outside.externalToolCalls).toHaveLength(1);
  });

  it("still reports the delivery when the cut comes while deleting the leads, after the conversations went", async () => {
    const p = await person();
    await db().execute(sql.raw(`create function privacy_test_block_leads() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block before delete on led_leads for each row execute function privacy_test_block_leads()`));
    try {
      expect(await errorOf(() => eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] }))).toBeInstanceOf(Error);
    } finally {
      await db().execute(sql.raw(`drop trigger privacy_test_block on led_leads`));
      await db().execute(sql.raw(`drop function privacy_test_block_leads()`));
    }
    expect(await count("cnv_conversations", [p.withLead, p.other])).toBe(0);
    expect(await count("led_leads", [p.leadId])).toBe(1);

    const retried = await eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] });
    expect(retried.erased).toEqual({ leads: 1, conversations: 0 });
    expect(retried.outside.deliveredLeads).toEqual([{ leadId: p.leadId, deliveredAt: new Date("2026-05-01T10:00:00Z") }]);
  });

  it("sweeps again what a turn in flight wrote after the first read: a lead of an erased conversation, and a cost pointer set again", async () => {
    const p = await person();
    const lateLead = randomUUID();
    // A pointer already released that a model step in flight sets again once the conversation is gone.
    await db().execute(sql`
      insert into mdl_calls (turn_id, step, client_id, bot_id, conversation_id, purpose, key_mode, model_requested, outcome, cost_state, error_code)
      values (${randomUUID()}, 0, ${p.bot.clientId}, ${p.bot.botId}, null, 'chat', 'instance', 'openai/gpt-5.5', 'started', 'pending', 'inflight')`);
    // What the in-flight turn does the moment the conversation is deleted: save_contact captures a lead (its delivery pending, worked a moment ago) and a step re-sets the pointer.
    await db().execute(sql.raw(`create function privacy_test_inflight() returns trigger language plpgsql as $$ begin
      insert into led_leads (id, bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, delivery, last_attempt_at)
      values ('${lateLead}', old.bot_id::uuid, old.client_id, old.id, gen_random_uuid(), 'es', jsonb_build_object('email', 'late@example.test'), 'late@example.test', 'pending', now());
      update mdl_calls set conversation_id = old.id::text where bot_id = old.bot_id and error_code = 'inflight';
      return old; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_inflight after delete on cnv_conversations for each row when (old.id = '${p.other}') execute function privacy_test_inflight()`));
    let report;
    try {
      report = await eraseSubject(admin, { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] });
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_inflight on cnv_conversations"));
      await db().execute(sql.raw("drop function privacy_test_inflight()"));
    }

    // The second conversation had no lead when it was read; the turn in flight gave it one. That lead is gone too, counted, audited and reported as possibly delivered.
    expect(await count("led_leads", [p.leadId, lateLead])).toBe(0);
    expect(report.erased).toEqual({ leads: 2, conversations: 2 });
    expect(report.outside.possiblyDeliveredLeads).toEqual([{ leadId: lateLead, lastAttemptAt: expect.any(Date) }]);
    expect(report.outside.deliveredLeads.map((entry) => entry.leadId)).toEqual([p.leadId]);
    const audited = await db().execute<{ subject_id: string }>(sql`select subject_id from plt_audit_log where action = 'privacy.erase' and subject_type = 'lead' and subject_id = ${lateLead}`);
    expect(audited).toHaveLength(1);
    // And the pointer the step set again was released by the last pass.
    const [pointer] = await db().execute<{ conversation_id: string | null }>(sql`select conversation_id from mdl_calls where error_code = 'inflight' and bot_id = ${p.bot.botId}`);
    expect(pointer?.conversation_id).toBeNull();
  });

  it("keeps a lead of an erased conversation that the admin did not tick, also when the erasure is repeated", async () => {
    const p = await person();
    const bystanderOfConversation = await lead(p.bot, p.other, { email: `kept.${tag()}@example.com` });
    const ids = { leadIds: [p.leadId], conversationIds: [p.withLead, p.other] };

    const first = await eraseSubject(admin, ids);
    expect(first.erased).toEqual({ leads: 1, conversations: 2 });
    expect(await count("led_leads", [bystanderOfConversation])).toBe(1);
    // Repeating it, with the conversations already gone, does not sweep it either.
    expect((await eraseSubject(admin, ids)).erased).toEqual({ leads: 0, conversations: 0 });
    expect(await count("led_leads", [bystanderOfConversation])).toBe(1);
  });

  it("reports as possibly delivered every erased lead whose delivery was attempted without a confirmation, whatever its state or age", async () => {
    const bot = await seedBot();
    const make = async (set: string) => {
      const id = await leadWithoutConversation(bot, { email: `inflight.${tag()}@example.com` });
      await db().execute(sql.raw(`update led_leads set ${set} where id = '${id}'`));
      return id;
    };
    const recent = await make("delivery = 'pending', last_attempt_at = now() - interval '20 seconds'");
    const waiting = await make("delivery = 'pending', last_attempt_at = now() - interval '10 minutes'");
    const neverTried = await make("delivery = 'pending'");
    const failed = await make("delivery = 'failed', last_attempt_at = now() - interval '3 days', last_error_code = 'timeout'");
    // Corrected after an attempt, with the webhook already off.
    const switchedOff = await make("delivery = 'none', last_attempt_at = now() - interval '1 hour'");
    const resent = await make("delivery = 'pending', last_attempt_at = now(), delivered_revision = 1, delivered_at = now() - interval '1 day'");

    const { outside, erased } = await eraseSubject(admin, { leadIds: [recent, waiting, neverTried, failed, switchedOff, resent], conversationIds: [] });
    expect(erased.leads).toBe(6);
    expect(outside.possiblyDeliveredLeads.map((entry) => entry.leadId).toSorted()).toEqual([recent, waiting, failed, switchedOff].toSorted());
    expect(outside.deliveredLeads.map((entry) => entry.leadId)).toEqual([resent]);
  });

  it("deletes nothing for a client scope", async () => {
    const p = await person();
    expect(await errorOf(() => eraseSubject(asClient(p.bot.clientId), { leadIds: [p.leadId], conversationIds: [p.withLead] }))).toBeInstanceOf(ForbiddenError);
    expect(await count("cnv_conversations", [p.withLead])).toBe(1);
    expect(await count("led_leads", [p.leadId])).toBe(1);
    expect(await pointerOf(p.calls[0] as string)).toBe(p.withLead);
  });
});

describe("deleteConversation", () => {
  it("lets the admin and the client's own user delete a conversation, with or without messages, and releases its cost pointer keeping the cost", async () => {
    const bot = await seedBot();
    const written = await conversation(bot, [["user", "hola"]]);
    const call = await modelCall(bot, written, "0.5");
    const empty = await conversation(bot, []);
    const byAdmin = await conversation(bot, [["user", "hola"]]);

    await deleteConversation(asClient(bot.clientId), written);
    await deleteConversation(asClient(bot.clientId), empty);
    await deleteConversation(admin, byAdmin);

    expect(await count("cnv_conversations", [written, empty, byAdmin])).toBe(0);
    expect(await pointerOf(call)).toBeNull();
    const [cost] = await db().execute<{ cost_usd: string }>(sql`select cost_usd::text from mdl_calls where id = ${call}`);
    expect(Number(cost?.cost_usd)).toBe(0.5);
    expect((await auditFor({ type: "conversation", id: written }, { limit: 5 })).items[0]?.change.action).toBe("conversation.delete");
  });

  it("deletes the conversation's analysis with it, and keeps the conversation and records privacy.forget_failed when the analysis cannot be deleted", async () => {
    const bot = await seedBot();
    const [done, stuck] = [await conversation(bot, [["user", "hola"]]), await conversation(bot, [["user", "hola"]])];
    await analysis(bot, done, `resumen-${tag()}`);
    await analysis(bot, stuck, `resumen-${tag()}`);
    await deleteConversation(asClient(bot.clientId), done);
    expect(await analysesOf([done])).toBe(0);

    await db().execute(sql.raw(`create function privacy_test_block_analyses() returns trigger language plpgsql as $$ begin raise exception 'cannot forget'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block_analyses before delete on ana_analyses for each row execute function privacy_test_block_analyses()`));
    try {
      expect(await errorOf(() => deleteConversation(asClient(bot.clientId), stuck))).toBeInstanceOf(Error);
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_block_analyses on ana_analyses"));
      await db().execute(sql.raw("drop function privacy_test_block_analyses()"));
    }
    expect(await count("cnv_conversations", [stuck])).toBe(1);
    expect(await analysesOf([stuck])).toBe(1);
    expect((await listEvents({ clientId: bot.clientId, code: "privacy.forget_failed", limit: 5 })).items.map(({ subjectId, data }) => ({ subjectId, data }))).toEqual([{ subjectId: stuck, data: { code: "P0001" } }]);
    await deleteConversation(asClient(bot.clientId), stuck);
    expect(await count("cnv_conversations", [stuck])).toBe(0);
    expect(await analysesOf([stuck])).toBe(0);
  });

  it("deletes an analysis that was saved while the conversation was being deleted, and records without failing when that last release cannot be done", async () => {
    const bot = await seedBot();
    const [late, stuck] = [await conversation(bot, [["user", "hola"]]), await conversation(bot, [["user", "hola"]])];
    // An analysis in flight: the row appears right after the conversation is deleted, as when a save lands between the two steps.
    await db().execute(sql.raw(`create function privacy_test_late_analysis() returns trigger language plpgsql as $$ begin
      insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, status, summary_es, summary_en, intent, sentiment, resolution, model)
      values (old.id, old.client_id, old.bot_id, old.appearance_id, now(), 'done', 'tarde', 'late', 'price', 'neutral', 'resolved', 'vendor/model'); return old; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_late after delete on cnv_conversations for each row execute function privacy_test_late_analysis()`));
    try {
      await deleteConversation(asClient(bot.clientId), late);
      expect(await count("cnv_conversations", [late])).toBe(0);
      expect(await analysesOf([late])).toBe(0);

      // The conversation is gone and the last release fails: no error for the user, a recorded event, and the sweep takes the row.
      await db().execute(sql.raw(`create function privacy_test_block_late() returns trigger language plpgsql as $$ begin
        if not exists (select 1 from cnv_conversations where id = old.conversation_id) then raise exception 'cannot forget'; end if; return old; end $$`));
      await db().execute(sql.raw(`create trigger privacy_test_block_late before delete on ana_analyses for each row execute function privacy_test_block_late()`));
      await analysis(bot, stuck, `resumen-${tag()}`);
      await deleteConversation(asClient(bot.clientId), stuck);
    } finally {
      await db().execute(sql.raw("drop trigger if exists privacy_test_block_late on ana_analyses"));
      await db().execute(sql.raw("drop function if exists privacy_test_block_late()"));
      await db().execute(sql.raw("drop trigger privacy_test_late on cnv_conversations"));
      await db().execute(sql.raw("drop function privacy_test_late_analysis()"));
    }
    expect(await count("cnv_conversations", [stuck])).toBe(0);
    expect((await listEvents({ clientId: bot.clientId, code: "privacy.forget_failed", limit: 5 })).items.map(({ subjectId, data }) => ({ subjectId, data }))).toEqual([{ subjectId: stuck, data: { code: "P0001" } }]);
    expect(await analysesOf([stuck])).toBe(1);
  });

  it("answers NotFoundError and changes nothing for another client's, an unknown or a malformed id", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const foreign = await conversation(other, [["user", "ajena"]]);
    const call = await modelCall(other, foreign, "0.5");

    for (const id of [foreign, randomUUID(), "not-an-id"]) {
      expect(await errorOf(() => deleteConversation(asClient(mine.clientId), id))).toBeInstanceOf(NotFoundError);
    }
    expect(await count("cnv_conversations", [foreign])).toBe(1);
    expect(await pointerOf(call)).toBe(foreign);
  });

  it("keeps the conversation and records privacy.forget_failed when the pointer cannot be released", async () => {
    const bot = await seedBot();
    const id = await conversation(bot, [["user", "hola"]]);
    const call = await modelCall(bot, id, "0.5");
    await db().execute(sql.raw(`create function privacy_test_block_forget() returns trigger language plpgsql as $$ begin raise exception 'cannot forget'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block before update on mdl_calls for each row execute function privacy_test_block_forget()`));
    try {
      expect(await errorOf(() => deleteConversation(asClient(bot.clientId), id))).toBeInstanceOf(Error);
    } finally {
      await db().execute(sql.raw(`drop trigger privacy_test_block on mdl_calls`));
      await db().execute(sql.raw(`drop function privacy_test_block_forget()`));
    }
    expect(await count("cnv_conversations", [id])).toBe(1);
    expect(await pointerOf(call)).toBe(id);
    expect((await listEvents({ clientId: bot.clientId, code: "privacy.forget_failed", limit: 5 })).items.map(({ level, subjectType, subjectId, data }) => ({ level, subjectType, subjectId, data }))).toEqual([
      { level: "error", subjectType: "conversation", subjectId: id, data: { code: "P0001" } },
    ]);

    // Nothing was lost: with the cause gone, the same call finishes.
    await deleteConversation(asClient(bot.clientId), id);
    expect(await count("cnv_conversations", [id])).toBe(0);
    expect(await pointerOf(call)).toBeNull();
  });
});

/** plt_events refuses every insert, as when the database is half there. */
async function withBrokenEvents<T>(run: () => Promise<T>): Promise<T> {
  await db().execute(sql.raw(`create function privacy_test_no_events() returns trigger language plpgsql as $$ begin raise exception 'no events'; end $$`));
  await db().execute(sql.raw("create trigger privacy_test_no_events before insert on plt_events for each row execute function privacy_test_no_events()"));
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return await run();
  } finally {
    quiet.mockRestore();
    await db().execute(sql.raw("drop trigger privacy_test_no_events on plt_events"));
    await db().execute(sql.raw("drop function privacy_test_no_events()"));
  }
}

describe("an event that cannot be written", () => {
  it("does not hide why the cost pointer could not be released: the error thrown is the original one", async () => {
    const bot = await seedBot();
    const id = await conversation(bot, [["user", "hola"]]);
    await modelCall(bot, id, "0.5");
    await db().execute(sql.raw(`create function privacy_test_block_forget() returns trigger language plpgsql as $$ begin raise exception 'cannot forget'; end $$`));
    await db().execute(sql.raw("create trigger privacy_test_block before update on mdl_calls for each row execute function privacy_test_block_forget()"));
    try {
      const error = await withBrokenEvents(() => errorOf(() => deleteConversation(asClient(bot.clientId), id)));
      expect(error).toBeInstanceOf(ModelsStoreError);
      expect(error).toMatchObject({ code: "P0001" });
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_block on mdl_calls"));
      await db().execute(sql.raw("drop function privacy_test_block_forget()"));
    }
    expect(await count("cnv_conversations", [id])).toBe(1);
  });

  it("neither hides a failed purge step nor stops the leads step of the purge", async () => {
    const bot = await seedBot();
    const id = await conversation(bot, [["user", "viejo"]]);
    await db().execute(sql`update cnv_conversations set created_at = now() - interval '30 months', last_message_at = now() - interval '30 months' where id = ${id}`);
    const leadId = await leadWithoutConversation(bot, { email: `quiet.${tag()}@example.com` });
    await db().execute(sql`update led_leads set created_at = now() - interval '30 months' where id = ${leadId}`);
    await db().execute(sql.raw(`create function privacy_test_block_purge() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$`));
    await db().execute(sql.raw("create trigger privacy_test_block before delete on cnv_conversations for each row execute function privacy_test_block_purge()"));
    try {
      const error = await withBrokenEvents(() => errorOf(() => purgeDue()));
      expect(error).toMatchObject({ code: "purge_failed", step: "conversations" });
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_block on cnv_conversations"));
      await db().execute(sql.raw("drop function privacy_test_block_purge()"));
    }
    expect(await count("led_leads", [leadId])).toBe(0);
    expect(await count("cnv_conversations", [id])).toBe(1);
  });
});

describe("purgeDue", () => {
  it("is a daily job at 03:15 UTC without retries", () => {
    expect(purgeDueJob).toMatchObject({ name: "privacy.purge-due", options: { cron: "15 3 * * *", retryLimit: 0 } });
  });

  it("deletes what is past each bot's own period, in conversations and leads, alerts past 90 days, and records only the counts", async () => {
    const short = await seedBot();
    const byDefault = await seedBot();
    await setConversationRetention(admin, short.botId, 3);
    await setLeadRetention(admin, short.botId, 3);
    const marker = `privado-${tag()}`;
    const aged = async (bot: Bot, months: number) => {
      const id = await conversation(bot, [["user", `texto ${marker}`]]);
      await db().execute(sql`update cnv_conversations set created_at = now() - make_interval(months => ${months}) - interval '2 days', last_message_at = now() - make_interval(months => ${months}) where id = ${id}`);
      const leadId = await leadWithoutConversation(bot, { email: `purge.${tag()}@example.com` });
      await db().execute(sql`update led_leads set created_at = now() - make_interval(months => ${months}) where id = ${leadId}`);
      return { id, leadId };
    };
    const expired = [await aged(short, 4), await aged(byDefault, 13)];
    const kept = [await aged(short, 2), await aged(byDefault, 11)];
    // Lead retention defaults to 24 months, so the 13-month lead of the default bot stays.
    await conversation(byDefault, []); // an open session that never got a message stays too
    const { key } = await createAlertKey(admin, short.clientId);
    const alertIds = [];
    for (const title of [`old ${marker}`, "recent"]) {
      const result = await ingestAlert({ key, body: { level: "error", source: "n8n", title } });
      if (result.kind !== "accepted") throw new Error(result.kind);
      alertIds.push(result.id);
    }
    await db().execute(sql`update alr_alerts set received_at = now() - interval '91 days' where id = ${alertIds[0]!}`);

    await purgeDue();

    expect(await count("cnv_conversations", expired.map((e) => e.id))).toBe(0);
    expect(await count("cnv_conversations", kept.map((e) => e.id))).toBe(2);
    expect(await count("led_leads", [expired[0]?.leadId as string])).toBe(0);
    expect(await count("led_leads", [expired[1]?.leadId as string, ...kept.map((e) => e.leadId)])).toBe(3);

    const [event] = (await listEvents({ code: "privacy.purged", limit: 1 })).items;
    expect(await count("alr_alerts", alertIds)).toBe(1);
    expect(event).toMatchObject({ level: "info", code: "privacy.purged", clientId: null, subjectId: null, data: { conversations: 2, leads: 1, alerts: 1, complete: true } });
    expect(await registers()).not.toContain(marker);
  });

  it("leaves the rest for the next day when its time is up, and says it is not complete", async () => {
    const bot = await seedBot();
    const id = await conversation(bot, [["user", "viejo"]]);
    await db().execute(sql`update cnv_conversations set created_at = now() - interval '30 months', last_message_at = now() - interval '30 months' where id = ${id}`);
    await purgeDue({ budgetMs: 0 });
    expect(await count("cnv_conversations", [id])).toBe(1);
    expect((await listEvents({ code: "privacy.purged", limit: 1 })).items[0]?.data).toEqual({ conversations: 0, leads: 0, alerts: 0, complete: false });
    await purgeDue();
    expect(await count("cnv_conversations", [id])).toBe(0);
  });

  it("goes through more than one full batch in conversations and in leads, and records the whole count", async () => {
    const bot = await seedBot();
    const marker = `vencido-${tag()}`;
    await db().execute(sql`
      with made as (
        insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
        select ${bot.clientId}, ${bot.botId}, ${bot.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
          now() - interval '30 months', now() - interval '30 months' + interval '1 day', now() - interval '30 months'
        from generate_series(1, 501) returning id)
      insert into cnv_messages (conversation_id, role, text) select id, 'user', ${marker} from made`);
    await db().execute(sql`
      insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
      select ${bot.botId}, ${bot.clientId}, gen_random_uuid(), ${bot.appearanceId}, 'es', jsonb_build_object('email', 'p' || n || '@example.test'), 'p' || n || '@example.test', now() - interval '30 months'
      from generate_series(1, 501) n`);

    await purgeDue();

    expect(((await db().execute<{ n: number }>(sql`select count(*)::int as n from cnv_conversations where bot_id = ${bot.botId}`))[0] as { n: number }).n).toBe(0);
    expect(((await db().execute<{ n: number }>(sql`select count(*)::int as n from led_leads where bot_id = ${bot.botId}`))[0] as { n: number }).n).toBe(0);
    expect((await listEvents({ code: "privacy.purged", limit: 1 })).items[0]?.data).toEqual({ conversations: 501, leads: 501, alerts: 0, complete: true });
  });

  it("counts the batches that were deleted before a batch failed, and says the purge is not complete", async () => {
    const bot = await seedBot();
    await db().execute(sql`
      insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
      select ${bot.clientId}, ${bot.botId}, ${bot.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
        now() - interval '30 months', now() - interval '30 months' + interval '1 day', now() - interval '30 months'
      from generate_series(1, 501)`);
    // The 501st row deleted fails: the first batch of 500 is committed, the second is not.
    await db().execute(sql.raw("create sequence privacy_test_rows"));
    await db().execute(sql.raw(`create function privacy_test_second_batch() returns trigger language plpgsql as $$ begin if nextval('privacy_test_rows') > 500 then raise exception 'cut'; end if; return old; end $$`));
    await db().execute(sql.raw("create trigger privacy_test_second_batch before delete on cnv_conversations for each row execute function privacy_test_second_batch()"));
    try {
      expect(await errorOf(() => purgeDue())).toMatchObject({ code: "purge_failed", step: "conversations" });
    } finally {
      await db().execute(sql.raw("drop trigger privacy_test_second_batch on cnv_conversations"));
      await db().execute(sql.raw("drop function privacy_test_second_batch()"));
      await db().execute(sql.raw("drop sequence privacy_test_rows"));
    }
    expect(((await db().execute<{ n: number }>(sql`select count(*)::int as n from cnv_conversations where bot_id = ${bot.botId}`))[0] as { n: number }).n).toBe(1);
    expect((await listEvents({ code: "privacy.purge_failed", limit: 1 })).items[0]?.data).toEqual({ step: "conversations", code: "P0001", conversations: 500, leads: 0, alerts: 0, complete: false });
  });

  it("records privacy.purge_failed with the step and the code, fails the job, and still purges the other step", async () => {
    const bot = await seedBot();
    const leadId = await leadWithoutConversation(bot, { email: `late.${tag()}@example.com` });
    await db().execute(sql`update led_leads set created_at = now() - interval '30 months' where id = ${leadId}`);
    const id = await conversation(bot, [["user", "viejo"]]);
    await db().execute(sql`update cnv_conversations set created_at = now() - interval '30 months', last_message_at = now() - interval '30 months' where id = ${id}`);

    await db().execute(sql.raw(`create function privacy_test_block_purge() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$`));
    await db().execute(sql.raw(`create trigger privacy_test_block before delete on cnv_conversations for each row execute function privacy_test_block_purge()`));
    try {
      expect(await errorOf(() => purgeDue())).toMatchObject({ code: "purge_failed", step: "conversations" });
    } finally {
      await db().execute(sql.raw(`drop trigger privacy_test_block on cnv_conversations`));
      await db().execute(sql.raw(`drop function privacy_test_block_purge()`));
    }
    expect(await count("cnv_conversations", [id])).toBe(1);
    expect(await count("led_leads", [leadId])).toBe(0);
    const [event] = (await listEvents({ code: "privacy.purge_failed", limit: 1 })).items;
    expect(event).toMatchObject({ level: "error", data: { step: "conversations", code: "P0001", conversations: 0, leads: 0 } });

    await purgeDue();
    expect(await count("cnv_conversations", [id])).toBe(0);
  });
});
