import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { captureLead, defineForm, deliverLead, deliverLeadJob, erasePerson, exportPerson, findByConversations, findPerson, setWebhook } from ".";
import { ledLeads } from "./schema";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

let hits = 0;
const server = createServer((req, res) => {
  hits += 1;
  req.resume();
  res.writeHead(200).end("ok");
});
let webhookUrl = "";

beforeAll(async () => {
  await runMigrations(url);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  webhookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  registerJob(deliverLeadJob.name, deliverLead, deliverLeadJob.options);
  await startSender({ url });
});
afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await stopWorker({ timeoutMs: 5_000 });
  await closeDb();
});

const tag = () => randomUUID().slice(0, 8);

async function seedBot(webhook = false) {
  const clientId = (await createClient(admin, { name: `Person ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
  await defineForm(admin, botId, {
    enabled: true,
    fields: [
      { key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true },
      { key: "name", labels: { es: "Nombre", en: "Name" }, type: "text", required: false },
      { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
    ],
  });
  if (webhook) {
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, botId, { url: webhookUrl, headers: [], enabled: true });
  }
  return { clientId, botId, appearanceId };
}
type Seeded = Awaited<ReturnType<typeof seedBot>>;

/** Captures a lead through the core and returns its id and conversation. */
async function capture(bot: Seeded, fields: Record<string, string>): Promise<{ id: string; conversationId: string }> {
  const { conversationId } = await openSession({ clientId: bot.clientId, botId: bot.botId, appearanceId: bot.appearanceId, language: "es" });
  await captureLead({ botId: bot.botId, conversationId, appearanceId: bot.appearanceId, language: "es", fields });
  const [row] = await getDb().select({ id: ledLeads.id }).from(ledLeads).where(sql`${ledLeads.conversationId} = ${conversationId}`);
  return { id: (row as { id: string }).id, conversationId };
}

const idsOf = (search: { items: { id: string }[] }) => search.items.map((item) => item.id);

describe("findPerson", () => {
  it("finds a lead by the email in any case and with spaces, as capture stores it", async () => {
    const bot = await seedBot();
    const email = `Ana.${tag()}@Example.com`;
    const first = await capture(bot, { email });
    await capture(bot, { email: `other.${tag()}@example.com` });

    for (const query of [email, email.toLowerCase(), `  ${email.toUpperCase()} `]) {
      const found = await findPerson(admin, { email: query });
      expect(idsOf(found)).toEqual([first.id]);
      expect(found.items[0]).toMatchObject({ botId: bot.botId, clientId: bot.clientId, conversationId: first.conversationId, reasons: ["email"] });
    }
    // The whole address: a piece of it is not a person.
    expect((await findPerson(admin, { email: email.slice(0, 8) })).items).toEqual([]);
  });

  it("finds a lead by the phone however it is written, once it has its country, and none without it", async () => {
    const bot = await seedBot();
    const digits = `6${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const lead = await capture(bot, { email: `p.${tag()}@example.com`, phone: `+34 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` });

    for (const phone of [`+34${digits}`, `0034 ${digits.slice(0, 3)}.${digits.slice(3)}`, `+34 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`]) {
      expect(idsOf(await findPerson(admin, { phone }))).toEqual([lead.id]);
    }
    expect((await findPerson(admin, { phone: digits })).items).toEqual([]);
    expect((await findPerson(admin, { phone: "not a phone" })).items).toEqual([]);
    expect(idsOf(await findPerson(admin, { phone: `+34${digits}` }))).toEqual([lead.id]);
  });

  it("says why each lead matched when both keys are given, and finds the leads of either", async () => {
    const bot = await seedBot();
    const email = `both.${tag()}@example.com`;
    const phone = `+346${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const both = await capture(bot, { email, phone });
    const byEmail = await capture(bot, { email: email.toUpperCase() });
    const byPhone = await capture(bot, { email: `x.${tag()}@example.com`, phone });

    const found = await findPerson(admin, { email, phone });
    expect(Object.fromEntries(found.items.map((item) => [item.id, item.reasons]))).toEqual({
      [both.id]: ["email", "phone"],
      [byEmail.id]: ["email"],
      [byPhone.id]: ["phone"],
    });
    expect(found.truncated).toBe(false);
  });

  it("finds a lead by any of the form's emails and phones, and says why", async () => {
    const bot = await seedBot();
    await defineForm(admin, bot.botId, {
      enabled: true,
      fields: [
        { key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true },
        { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
        { key: "whatsapp", labels: { es: "WhatsApp", en: "WhatsApp" }, type: "phone", required: false },
        { key: "billing_email", labels: { es: "Correo de facturación", en: "Billing email" }, type: "email", required: false },
      ],
    });
    const billing = `Billing.${tag()}@Example.com`;
    const digits = `6${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const lead = await capture(bot, { email: `main.${tag()}@example.com`, phone: "+34911111111", whatsapp: `+34 ${digits}`, billing_email: billing });
    await capture(bot, { email: `other.${tag()}@example.com`, whatsapp: "+34922222222" });

    const reasons = async (query: { email?: string; phone?: string }) => (await findPerson(admin, query)).items.map((item) => [item.id, item.reasons]);
    expect(await reasons({ email: billing.toUpperCase() })).toEqual([[lead.id, ["email"]]]);
    expect(await reasons({ phone: `0034 ${digits}` })).toEqual([[lead.id, ["phone"]]]);
    expect(await reasons({ email: billing, phone: `+34${digits}` })).toEqual([[lead.id, ["email", "phone"]]]);
  });

  it("returns 200 leads at most and says there are more", async () => {
    const bot = await seedBot();
    const email = `many.${tag()}@example.com`;
    await getDb().execute(sql`
      insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm)
      select ${bot.botId}, ${bot.clientId}, gen_random_uuid(), gen_random_uuid(), 'es', jsonb_build_object('email', ${email}::text), ${email} from generate_series(1, 201)`);
    const found = await findPerson(admin, { email });
    expect(found.items).toHaveLength(200);
    expect(found.truncated).toBe(true);
  });

  it("is for the admin only, and asks for a key", async () => {
    const bot = await seedBot();
    const as = asClient(bot.clientId);
    expect(await findPerson(as, { email: "a@example.com" }).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await findByConversations(as, []).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await exportPerson(as, []).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await erasePerson(as, []).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await findPerson(admin, {}).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    for (const input of [{ email: "ana\0@example.com" }, { phone: "+34600\u0000111222" }]) {
      expect(await findPerson(admin, input).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
  });
});

describe("findByConversations", () => {
  it("returns the leads of those conversations, whether or not they exist as conversations", async () => {
    const bot = await seedBot();
    const mine = await capture(bot, { email: `c.${tag()}@example.com` });
    await capture(bot, { email: `d.${tag()}@example.com` });
    const found = await findByConversations(admin, [mine.conversationId, randomUUID()]);
    expect(found).toMatchObject([{ id: mine.id, botId: bot.botId, clientId: bot.clientId, conversationId: mine.conversationId }]);
    expect(Object.keys(found[0] ?? {}).toSorted()).toEqual(["botId", "clientId", "conversationId", "createdAt", "id"]);
    expect(await findByConversations(admin, [])).toEqual([]);
    expect(await findByConversations(admin, ["nope"]).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
  });
});

describe("exportPerson", () => {
  it("returns the fields, the delivery state, when it was delivered and the minutes it saved", async () => {
    const bot = await seedBot();
    const email = `e.${tag()}@example.com`;
    const lead = await capture(bot, { email, name: "Eva", phone: "+34600111222" });
    const none = await capture(bot, { email: `f.${tag()}@example.com` });
    await getDb().execute(sql`update led_leads set delivery = 'delivered', delivered_revision = 1, delivered_at = '2026-05-01T10:00:00Z', time_saved_minutes = 5 where id = ${lead.id}`);

    const exported = await exportPerson(admin, [lead.id, none.id, randomUUID()]);
    expect(exported.map((row) => row.id).toSorted()).toEqual([lead.id, none.id].toSorted());
    const mine = exported.find((row) => row.id === lead.id);
    expect(mine).toMatchObject({
      botId: bot.botId,
      clientId: bot.clientId,
      conversationId: lead.conversationId,
      language: "es",
      fields: { email, name: "Eva", phone: "+34600111222" },
      revision: 1,
      delivery: "delivered",
      timeSavedMinutes: 5,
    });
    expect(mine?.deliveredAt?.toISOString()).toBe("2026-05-01T10:00:00.000Z");
    expect(exported.find((row) => row.id === none.id)).toMatchObject({ delivery: "none", deliveredAt: null, timeSavedMinutes: null });
    // Nothing of the delivery's machinery: no attempts, no error code, no normalised copies.
    expect(Object.keys(mine ?? {}).toSorted()).toEqual([
      "appearanceId", "botId", "clientId", "conversationId", "createdAt", "deliveredAt", "delivery", "fields", "id", "language", "revision", "timeSavedMinutes", "updatedAt",
    ]);
  });
});

describe("erasePerson", () => {
  it("deletes the leads, says which had been delivered and when, and is idempotent", async () => {
    const bot = await seedBot();
    const delivered = await capture(bot, { email: `g.${tag()}@example.com` });
    const never = await capture(bot, { email: `h.${tag()}@example.com` });
    const stays = await capture(bot, { email: `i.${tag()}@example.com` });
    await getDb().execute(sql`update led_leads set delivery = 'delivered', delivered_revision = 1, delivered_at = '2026-05-01T10:00:00Z' where id = ${delivered.id}`);

    const first = await erasePerson(admin, [delivered.id, never.id, randomUUID()]);
    expect(first.map(({ id, delivered: sent, deliveredAt }) => [id, sent, deliveredAt?.toISOString() ?? null]).toSorted()).toEqual(
      [
        [delivered.id, true, "2026-05-01T10:00:00.000Z"],
        [never.id, false, null],
      ].toSorted(),
    );
    expect(await getDb().select({ id: ledLeads.id }).from(ledLeads).where(inArray(ledLeads.id, [delivered.id, never.id, stays.id]))).toEqual([{ id: stays.id }]);
    expect(await erasePerson(admin, [delivered.id, never.id])).toEqual([]);
    expect(await erasePerson(admin, [])).toEqual([]);
  });

  it("says where each lead's delivery stood when it was deleted", async () => {
    const bot = await seedBot();
    const pending = await capture(bot, { email: `m.${tag()}@example.com` });
    const idle = await capture(bot, { email: `n.${tag()}@example.com` });
    await getDb().execute(sql`update led_leads set delivery = 'pending', last_attempt_at = now() - interval '5 seconds' where id = ${pending.id}`);

    const erased = await erasePerson(admin, [pending.id, idle.id]);
    const byId = Object.fromEntries(erased.map((entry) => [entry.id, entry]));
    expect(byId[pending.id]).toMatchObject({ delivery: "pending", delivered: false, deliveredAt: null });
    const attempt = byId[pending.id]?.lastAttemptAt;
    expect(attempt).toBeInstanceOf(Date);
    expect(Date.now() - (attempt?.getTime() ?? 0)).toBeLessThan(60_000);
    expect(byId[idle.id]).toMatchObject({ delivery: "none", lastAttemptAt: null });
  });

  it("sends nothing for a lead erased while its delivery was pending", async () => {
    const bot = await seedBot(true);
    const lead = await capture(bot, { email: `j.${tag()}@example.com` });
    const [queued] = await getDb().execute<{ state: string }>(sql`select state from pgboss.job where name = ${deliverLeadJob.name} and singleton_key = ${lead.id}`);
    expect(queued?.state).toBe("created");
    const [pending] = await getDb().select({ delivery: ledLeads.delivery }).from(ledLeads).where(sql`${ledLeads.id} = ${lead.id}`);
    expect(pending?.delivery).toBe("pending");

    const control = await capture(bot, { email: `k.${tag()}@example.com` });
    await erasePerson(admin, [lead.id]);
    hits = 0;
    // The queued job is the one the worker would run when it is due: it finds no row. The control, not erased, is sent.
    await deliverLead({ leadId: lead.id }, { retryCount: 0, retryLimit: 6 });
    expect(hits).toBe(0);
    await deliverLead({ leadId: control.id }, { retryCount: 0, retryLimit: 6 });
    expect(hits).toBe(1);
  });
});
