import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sql, TransactionRollbackError } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, onTestFinished, vi } from "vitest";

import { createAppearance } from "@/cores/appearances";
import { createBot, setBotLanguages } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { deleteConversation, openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  captureLead,
  defineForm,
  deleteLead,
  deliverLead,
  deliverLeadJob,
  exportCsv,
  formFields,
  formLabels,
  formLabelsOfBots,
  getForm,
  getLead,
  listLeads,
  resendLead,
  setWebhook,
  testWebhook,
  type DefineFormInput,
  type ListLeadsInput,
  type SetWebhookInput,
} from ".";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

// --------------------------------------------------------------------------- the webhook under test

interface Received {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}
const received: Received[] = [];
let answer: (res: ServerResponse) => void | Promise<void> = (res) => void res.writeHead(200).end("ok");
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", async () => {
    received.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown> });
    await answer(res);
  });
});
const status = (code: number, headers: Record<string, string> = {}) => (res: ServerResponse) => void res.writeHead(code, headers).end("response body that must never be returned");
let webhookUrl = "";

beforeAll(async () => {
  await runMigrations(url);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  webhookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  // The deliveries are made by calling deliverLead; the sender only queues, and the job rows are inspected.
  registerJob(deliverLeadJob.name, deliverLead, deliverLeadJob.options);
  await startSender({ url });
});

afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await stopWorker({ timeoutMs: 5_000 });
  await closeDb();
});

// --------------------------------------------------------------------------- helpers

const tag = () => randomUUID().slice(0, 8);
const fieldsOf = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as InvalidInputError).fields;

const form: DefineFormInput = {
  enabled: true,
  fields: [
    { key: "email", labels: { es: "Correo electrónico", en: "Email" }, type: "email", required: true },
    { key: "name", labels: { es: "Nombre", en: "Name" }, type: "text", required: false },
    { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
    { key: "note", labels: { es: "Nota", en: "Note" }, type: "textarea", required: false },
  ],
};

async function seedBot(options: { form?: boolean; webhook?: Partial<SetWebhookInput> | false } = {}) {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (
    await createAppearance(admin, botId, { name: `Brand ${tag()}`, domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })
  ).id;
  if (options.form !== false) await defineForm(admin, botId, form);
  if (options.webhook !== false && options.form !== false) {
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, botId, { url: webhookUrl, headers: [], enabled: true, ...options.webhook });
  }
  return { clientId, botId, appearanceId, client: asClient(clientId) };
}
type Seeded = Awaited<ReturnType<typeof seedBot>>;

const textField = (key: string) => ({ key, labels: { es: key, en: key }, type: "text" as const, required: false });
/** The email field's own labels, which every read of a form gives it for the languages it has none of its own for (LED-D3). */
const emailLabels = { es: "Correo electrónico", en: "Email", fr: "Adresse e-mail", pt: "Endereço de email", de: "E-Mail-Adresse", it: "Indirizzo email" };
const visitor = { email: "Ana.Perez@Example.com", name: "Ana", phone: "+34 600 111 222" };
const openConversation = async ({ clientId, botId, appearanceId }: Seeded) => (await openSession({ clientId, botId, appearanceId, language: "es" })).conversationId;
const capture = async (seeded: Seeded, fields: Record<string, unknown> = visitor, conversationId?: string) =>
  captureLead({ botId: seeded.botId, conversationId: conversationId ?? (await openConversation(seeded)), appearanceId: seeded.appearanceId, language: "es", fields });

async function leadOf(seeded: Seeded, scope: Scope = admin) {
  const [lead] = (await listLeads(scope, { botId: seeded.botId, limit: 1 })).items;
  if (!lead) throw new Error("no lead");
  return lead;
}
const row = async (id: string) =>
  [...(await getDb().execute<Record<string, unknown>>(sql`select * from led_leads where id = ${id}`))][0] as Record<string, unknown>;
const jobsOf = async (leadId: string) =>
  [...(await getDb().execute<{ data: unknown; delay_seconds: string }>(
    sql`select data, extract(epoch from start_after - created_on) as delay_seconds from pgboss.job where name = ${deliverLeadJob.name} and singleton_key = ${leadId}`,
  ))];
const leadsAuditOf = async (botId: string) =>
  (await auditFor({ type: "bot", id: botId }, { limit: 20 })).items.toReversed().filter((entry) => entry.change.action.startsWith("leads."));
// The export arrives in pieces; whole, it is what a spreadsheet gets.
async function exportAll(...args: Parameters<typeof exportCsv>) {
  const result = await exportCsv(...args);
  let csv = "";
  for await (const chunk of result.chunks) csv += chunk;
  return { csv, rowCount: result.rowCount };
}
const eventsOf = async (clientId: string) =>
  (await listEvents({ clientId, limit: 20 })).items.map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

async function capturingLogs<T>(run: () => Promise<T>): Promise<{ value: T; logged: string }> {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const value = await run();
    return { value, logged: JSON.stringify([...error.mock.calls, ...warn.mock.calls]) };
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
}

function reset() {
  received.length = 0;
  answer = status(200);
}

// --------------------------------------------------------------------------- tests

describe("leads: the form", () => {
  it("starts with the email field, off, and creates its row on the first command, auditing field names only", async () => {
    const seeded = await seedBot({ form: false });
    const defaults = await getForm(admin, seeded.botId);
    expect(defaults).toEqual({
      botId: seeded.botId,
      enabled: false,
      fields: [{ key: "email", labels: emailLabels, type: "email", required: true }],
      retentionMonths: 24,
      webhook: { url: "", enabled: false, format: "envelope", headers: [] },
    });
    expect(await formFields(seeded.botId)).toBeNull();

    await defineForm(admin, seeded.botId, form);
    // The email row was created with its built-in labels, which the languages the form does not send keep.
    expect(await formFields(seeded.botId)).toEqual(form.fields.map((field) => (field.key === "email" ? { ...field, labels: emailLabels } : field)));
    expect((await getForm(admin, seeded.botId)).enabled).toBe(true);
    const entries = await leadsAuditOf(seeded.botId);
    expect(entries.map((entry) => [entry.change.action, entry.change.fields])).toEqual([["leads.define_form", ["enabled", "fields"]]]);
    expect(entries[0]?.subject).toEqual({ type: "bot", id: seeded.botId, clientId: seeded.clientId });
  });

  it("answers a form that is switched off or unknown with null for the agent", async () => {
    const seeded = await seedBot({ webhook: false });
    await defineForm(admin, seeded.botId, { ...form, enabled: false });
    expect(await formFields(seeded.botId)).toBeNull();
    expect(await formFields(randomUUID())).toBeNull();
    expect(await formFields("not-a-uuid")).toBeNull();
  });

  it("records nothing when the form does not change, and refuses an invalid one with its codes", async () => {
    const seeded = await seedBot({ webhook: false });
    await defineForm(admin, seeded.botId, form);
    expect(await leadsAuditOf(seeded.botId)).toHaveLength(1);
    expect(await fieldsOf(defineForm(admin, seeded.botId, { enabled: true, fields: [] }))).toEqual({ fields: "email_first" });
    expect(await fieldsOf(defineForm(admin, seeded.botId, { enabled: true, fields: [form.fields[0]!, { ...form.fields[1]!, key: "Bad Key" }] }))).toEqual({
      "fields.1.key": "invalid",
    });
  });

  it("needs a label in each language the bot offers beyond Spanish and English, and gives the agent each field's", async () => {
    const seeded = await seedBot({ form: false });
    await setBotLanguages(admin, seeded.botId, { languages: ["es", "en", "fr"], defaultLanguage: "es" });
    expect(await fieldsOf(defineForm(admin, seeded.botId, form))).toEqual(
      Object.fromEntries(form.fields.map((_, index) => [`fields.${index}.labels.fr`, "required"])),
    );
    expect(await leadsAuditOf(seeded.botId)).toEqual([]);
    const french = ["Adresse e-mail", "Nom", "Téléphone", "Note"];
    const withFrench = { ...form, fields: form.fields.map((field, index) => ({ ...field, labels: { ...field.labels, fr: french[index]! } })) };
    await defineForm(admin, seeded.botId, withFrench);
    expect((await formFields(seeded.botId))?.map((field) => field.labels.fr)).toEqual(french);
  });

  it("keeps the labels of a language the bot stops offering, and gives them back when it offers it again", async () => {
    const seeded = await seedBot({ form: false });
    await setBotLanguages(admin, seeded.botId, { languages: ["es", "en", "it"], defaultLanguage: "es" });
    const name = { key: "name", labels: { es: "Nombre", en: "Name", it: "Nome" }, type: "text" as const, required: false };
    await defineForm(admin, seeded.botId, { enabled: true, fields: [{ ...form.fields[0]!, labels: { ...form.fields[0]!.labels, it: "Email" } }, name] });
    await setBotLanguages(admin, seeded.botId, { languages: ["es", "en"], defaultLanguage: "es" });
    // The panel sends only the labels it shows.
    await defineForm(admin, seeded.botId, { enabled: true, fields: [form.fields[0]!, { ...name, labels: { es: "Nombre completo", en: "Full name" } }] });
    expect((await getForm(admin, seeded.botId)).fields[1]?.labels).toEqual({ es: "Nombre completo", en: "Full name", it: "Nome" });
    await setBotLanguages(admin, seeded.botId, { languages: ["es", "en", "it"], defaultLanguage: "es" });
    expect((await formFields(seeded.botId))?.map((field) => field.labels.it)).toEqual(["Email", "Nome"]);
  });

  it("shows a language the bot offers but the form has no label for in the default language's, then in English; the email in its own", async () => {
    const seeded = await seedBot({ webhook: false });
    await setBotLanguages(admin, seeded.botId, { languages: ["es", "en", "de"], defaultLanguage: "es" });
    const german = await formFields(seeded.botId);
    expect(german?.map((field) => field.labels.de)).toEqual(["E-Mail-Adresse", "Nombre", "Teléfono", "Nota"]);
    await setBotLanguages(admin, seeded.botId, { languages: ["en", "de", "pt"], defaultLanguage: "de" });
    expect((await formFields(seeded.botId))?.map((field) => field.labels.pt)).toEqual(["Endereço de email", "Name", "Phone", "Note"]);
  });

  it("is for the admin only, and a bot that does not exist is not found", async () => {
    const seeded = await seedBot();
    await expect(defineForm(seeded.client, seeded.botId, form)).rejects.toThrow(ForbiddenError);
    await expect(setWebhook(seeded.client, seeded.botId, { url: "", headers: [], enabled: false })).rejects.toThrow(ForbiddenError);
    await expect(testWebhook(seeded.client, seeded.botId)).rejects.toThrow(ForbiddenError);
    await expect(getForm(seeded.client, seeded.botId)).rejects.toThrow(ForbiddenError);
    await expect(defineForm(admin, randomUUID(), form)).rejects.toThrow(NotFoundError);
    await expect(defineForm(admin, "not-a-uuid", form)).rejects.toThrow(NotFoundError);
    await expect(getForm(admin, randomUUID())).rejects.toThrow(NotFoundError);
  });
});

describe("leads: the webhook", () => {
  it("validates the URL against the SSRF policy and the internal hosts, and clearing it needs the webhook off", async () => {
    const seeded = await seedBot({ webhook: false });
    await updateSettings(admin, { internalHosts: null });
    const set = (urlText: string, enabled = true) => setWebhook(admin, seeded.botId, { url: urlText, headers: [], enabled });
    expect(await fieldsOf(set(webhookUrl))).toEqual({ url: "invalid" });
    expect(await fieldsOf(set("https://127.0.0.1/hook"))).toEqual({ url: "blocked_address" });
    expect(await fieldsOf(set("https://user:pass@hooks.example.com/x"))).toEqual({ url: "invalid" });
    expect(await fieldsOf(set("ftp://hooks.example.com/x"))).toEqual({ url: "invalid" });
    expect(await fieldsOf(set("", true))).toEqual({ url: "required" });
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await set(webhookUrl);
    expect((await getForm(admin, seeded.botId)).webhook).toMatchObject({ url: webhookUrl, enabled: true });
    await set("", false);
    expect((await getForm(admin, seeded.botId)).webhook).toEqual({ url: "", enabled: false, format: "envelope", headers: [] });
  });

  it("sets the body format, audits its name only, and keeps the stored one when a caller sends none", async () => {
    const seeded = await seedBot({ webhook: false });
    const set = (format?: SetWebhookInput["format"]) => setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: true, ...(format === undefined ? {} : { format }) });
    expect((await getForm(admin, seeded.botId)).webhook.format).toBe("envelope");

    await set();
    expect((await getForm(admin, seeded.botId)).webhook.format).toBe("envelope");
    await set("flat");
    expect((await getForm(admin, seeded.botId)).webhook.format).toBe("flat");
    // Sending nothing is not sending the default.
    await set();
    expect((await getForm(admin, seeded.botId)).webhook.format).toBe("flat");
    // The same format again changes nothing and writes nothing.
    await set("flat");
    await set("envelope");
    expect((await getForm(admin, seeded.botId)).webhook.format).toBe("envelope");
    expect(await fieldsOf(setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: true, format: "xml" as never }))).toEqual({ format: expect.any(String) });

    const entries = await leadsAuditOf(seeded.botId);
    expect(entries.map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["leads.define_form", ["enabled", "fields"]],
      ["leads.set_webhook", ["webhookUrl", "webhookEnabled"]],
      ["leads.set_webhook", ["webhookFormat"]],
      ["leads.set_webhook", ["webhookFormat"]],
    ]);
  });

  it("refuses bad header names and values with their codes", async () => {
    const seeded = await seedBot({ webhook: false });
    const set = (headers: SetWebhookInput["headers"]) => setWebhook(admin, seeded.botId, { url: "", headers, enabled: false });
    expect(await fieldsOf(set([{ name: "Host", value: "x", secret: false }]))).toEqual({ "headers.0.name": "forbidden" });
    expect(await fieldsOf(set([{ name: "X-A", value: "a", secret: false }, { name: "x-a", value: "b", secret: true }]))).toEqual({ "headers.1.name": "duplicate" });
    expect(await fieldsOf(set([{ name: "X-A", value: "a\r\nX-Evil: 1", secret: false }]))).toEqual({ "headers.0.value": "invalid" });
    expect(await fieldsOf(set([{ name: "X-A", value: "a\u0000", secret: true }]))).toEqual({ "headers.0.value": "invalid" });
    expect(await fieldsOf(set([{ name: "X-A", value: "é", secret: false }]))).toEqual({ "headers.0.value": "invalid" });
    expect(await fieldsOf(set([{ name: "X-A", secret: false }]))).toEqual({ "headers.0.value": "required" });
    expect(await fieldsOf(set([{ name: "X-A", secret: true }]))).toEqual({ "headers.0.value": "required" });
    expect(await fieldsOf(set([{ name: "X-A", value: "x".repeat(1001), secret: false }]))).toEqual({ "headers.0.value": "too_long" });
    expect(await fieldsOf(set(Array.from({ length: 11 }, (_, i) => ({ name: `X-${i}`, value: "v", secret: false }))))).toEqual({ headers: "too_many" });
  });

  it("encrypts secrets, never reads them back, and keeps a stored one when it is sent without a value", async () => {
    const seeded = await seedBot({ webhook: false });
    const secret = `secret-${randomUUID()}`;
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, seeded.botId, {
      url: webhookUrl,
      headers: [
        { name: "Authorization", value: secret, secret: true },
        { name: "X-Env", value: "prod", secret: false },
      ],
      enabled: true,
    });
    const shown = await getForm(admin, seeded.botId);
    expect(shown.webhook.headers).toEqual([
      { name: "Authorization", secret: true, configured: true },
      { name: "X-Env", secret: false, value: "prod" },
    ]);
    const stored = (await row2(seeded.botId)).headers as { name: string; valueEnc?: string; value?: string }[];
    expect(stored[0]?.valueEnc).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain(secret);
    const ciphertext = stored[0]?.valueEnc;

    // Sent again with no value, even with another letter case: the same ciphertext stays.
    await setWebhook(admin, seeded.botId, {
      url: webhookUrl,
      headers: [{ name: "authorization", secret: true }, { name: "X-Env", value: "staging", secret: false }],
      enabled: true,
    });
    expect(((await row2(seeded.botId)).headers as { valueEnc?: string }[])[0]?.valueEnc).toBe(ciphertext);
    expect(JSON.stringify(await getForm(admin, seeded.botId))).not.toMatch(new RegExp(`${secret}|v1:`));

    // A secret that does not exist yet, or a non-secret turned into a secret, needs its value.
    expect(await fieldsOf(setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [{ name: "X-New", secret: true }], enabled: true }))).toEqual({
      "headers.0.value": "required",
    });

    const entries = await leadsAuditOf(seeded.botId);
    expect(entries.map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["leads.define_form", ["enabled", "fields"]],
      ["leads.set_webhook", ["webhookUrl", "headers", "webhookEnabled"]],
      ["leads.set_webhook", ["headers"]],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(new RegExp(`${secret}|127.0.0.1|prod`));
  });

  it("never carries a stored secret to another origin: it has to be typed again, even after clearing the URL", async () => {
    const seeded = await seedBot({ webhook: { headers: [{ name: "X-Token", value: "token-one", secret: true }] } });
    const set = (urlText: string, value?: string) =>
      setWebhook(admin, seeded.botId, { url: urlText, headers: [{ name: "X-Token", secret: true, value }], enabled: urlText !== "" });
    const stored = async () =>
      [...(await getDb().execute(sql`select webhook_url, webhook_enabled, headers from led_forms where bot_id = ${seeded.botId}`))][0] as {
        webhook_url: string | null;
        headers: { valueEnc?: string }[];
      };
    const before = await stored();
    const audited = (await leadsAuditOf(seeded.botId)).length;

    // Another host, and the same host on another port.
    for (const elsewhere of ["https://other.example.com/hook", "http://127.0.0.1:9/hook"]) {
      expect(await fieldsOf(set(elsewhere))).toEqual({ "headers.0.value": "secrets_reentry_required" });
    }
    expect(await stored()).toEqual(before);
    expect(await leadsAuditOf(seeded.botId)).toHaveLength(audited);

    // Only the path: the secret stays as it was.
    await set(`${webhookUrl}/v2?x=1`);
    expect((await stored()).headers[0]?.valueEnc).toBe(before.headers[0]?.valueEnc);

    // Clearing the URL sends nothing, so it keeps the secret, but a URL written afterwards does not inherit it.
    await set("");
    expect(await fieldsOf(set("https://other.example.com/hook"))).toEqual({ "headers.0.value": "secrets_reentry_required" });
    expect((await stored()).webhook_url).toBeNull();

    await set("https://other.example.com/hook", "token-two");
    const after = await stored();
    expect(after.webhook_url).toBe("https://other.example.com/hook");
    expect(after.headers[0]?.valueEnc).not.toBe(before.headers[0]?.valueEnc);
  });

  it("cannot read a ciphertext moved to another bot or header", async () => {
    const one = await seedBot({ webhook: { headers: [{ name: "X-Token", value: "token-one", secret: true }] } });
    const two = await seedBot({ webhook: false });
    await getDb().execute(sql`update led_forms set headers = (select headers from led_forms where bot_id = ${one.botId}), webhook_url = ${webhookUrl}, webhook_enabled = true where bot_id = ${two.botId}`);
    reset();
    expect(await testWebhook(admin, two.botId)).toMatchObject({ ok: false, code: "secret_unreadable" });
    expect(received).toHaveLength(0);
  });
});

async function row2(botId: string) {
  return [...(await getDb().execute<{ headers: unknown }>(sql`select headers from led_forms where bot_id = ${botId}`))][0] as { headers: unknown };
}

describe("leads: testWebhook", () => {
  it("sends an example lead with the real shape and headers, and returns the status and duration, never the response body", async () => {
    reset();
    const seeded = await seedBot({ webhook: { headers: [{ name: "Authorization", value: "Bearer abc", secret: true }, { name: "X-Env", value: "prod", secret: false }] } });
    const result = await testWebhook(admin, seeded.botId);
    expect(result).toEqual({ ok: true, status: 200, durationMs: expect.any(Number), timeSaved: "absent" });
    expect(JSON.stringify(result)).not.toContain("response body");
    expect(received).toHaveLength(1);
    expect(received[0]?.headers).toMatchObject({
      "content-type": "application/json",
      "idempotency-key": "00000000-0000-0000-0000-000000000000:1",
      authorization: "Bearer abc",
      "x-env": "prod",
    });
    expect(received[0]?.body).toMatchObject({
      event: "lead.created",
      test: true,
      lead: { revision: 1, language: "en", fields: { email: "test@example.com", phone: "+34600000000" } },
      bot: { id: seeded.botId },
    });
    expect((await auditFor({ type: "bot", id: seeded.botId }, { limit: 10 })).items.map((entry) => entry.change.action)).toContain("leads.test_webhook");
  });

  it("tells the minutes the response reported from a value that is not valid (LED-D23)", async () => {
    reset();
    const seeded = await seedBot();
    answer = status(200, { "X-BubbleChat-Time-Saved": "5" });
    expect(await testWebhook(admin, seeded.botId)).toMatchObject({ ok: true, timeSaved: 5 });
    answer = status(200, { "X-BubbleChat-Time-Saved": "abc" });
    expect(await testWebhook(admin, seeded.botId)).toMatchObject({ ok: true, timeSaved: "invalid" });
  });

  it("sends the example in the flat shape, with the system keys and test, when the webhook is set to it", async () => {
    reset();
    const seeded = await seedBot({ webhook: { format: "flat", headers: [{ name: "X-Env", value: "prod", secret: false }] } });
    expect(await testWebhook(admin, seeded.botId)).toMatchObject({ ok: true, status: 200 });
    expect(received).toHaveLength(1);
    expect(received[0]?.headers).toMatchObject({
      "content-type": "application/json",
      "idempotency-key": "00000000-0000-0000-0000-000000000000:1",
      "x-env": "prod",
    });
    expect(received[0]?.body).toEqual({
      email: "test@example.com",
      name: "Example text",
      phone: "+34600000000",
      note: "Example message",
      visitor_id: "00000000-0000-0000-0000-000000000000",
      conversation_id: "00000000-0000-0000-0000-000000000000",
      event: "lead.created",
      revision: 1,
      test: true,
    });
  });

  it("answers with a code for a failure, for a webhook that was never set, and for one that is off", async () => {
    reset();
    const seeded = await seedBot();
    answer = status(500);
    expect(await testWebhook(admin, seeded.botId)).toEqual({ ok: false, code: "http_500", durationMs: expect.any(Number) });
    answer = status(302, { location: "http://127.0.0.1/elsewhere" });
    expect(await testWebhook(admin, seeded.botId)).toMatchObject({ ok: false, code: "redirect_refused" });
    const bare = await seedBot({ webhook: false });
    expect(await testWebhook(admin, bare.botId)).toEqual({ ok: false, code: "no_webhook" });
    // Switched off but saved: still testable, so it can be checked before it is turned on.
    await setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: false });
    answer = status(204);
    expect(await testWebhook(admin, seeded.botId)).toMatchObject({ ok: true, status: 204 });
  });
});

describe("leads: captureLead", () => {
  it("refuses a form that is off, with a stable code and no lead", async () => {
    const seeded = await seedBot({ webhook: false });
    await defineForm(admin, seeded.botId, { ...form, enabled: false });
    expect(await capture(seeded)).toEqual({ saved: false, errors: { _form: "disabled" } });
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(0);
  });

  it("returns codes by field, never the values", async () => {
    const seeded = await seedBot();
    const result = await capture(seeded, { email: "not an email", phone: "600 111 222", name: "x".repeat(501) });
    expect(result).toEqual({ saved: false, errors: { email: "invalid", name: "too_long", phone: "invalid" } });
    expect(JSON.stringify(result)).not.toContain("not an email");
    expect(await capture(seeded, { name: "Ana" })).toEqual({ saved: false, errors: { email: "required" } });
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(0);
  });

  it("stores only the defined fields, the normalised email and phone, and the bot's client", async () => {
    const seeded = await seedBot({ webhook: false });
    expect(await capture(seeded, { ...visitor, admin: "yes", undefinedValue: undefined, note: undefined })).toEqual({ saved: true, created: true });
    const lead = await leadOf(seeded);
    expect(lead).toMatchObject({
      botId: seeded.botId,
      appearanceId: seeded.appearanceId,
      language: "es",
      data: { email: "Ana.Perez@Example.com", name: "Ana", phone: "+34600111222" },
      email: "Ana.Perez@Example.com",
      revision: 1,
      delivery: "none",
    });
    expect(await row(lead.id)).toMatchObject({ client_id: seeded.clientId, email_norm: "ana.perez@example.com", phone_norm: "+34600111222", revision: 1 });
    expect(await jobsOf(lead.id)).toHaveLength(0);
  });

  it("is one lead per conversation: the same data changes nothing, other data raises the revision; only the first call created it", async () => {
    const seeded = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    expect(await capture(seeded, visitor, conversationId)).toEqual({ saved: true, created: true });
    const first = await leadOf(seeded);
    // The same data in another key order, with spaces, another way of writing the phone and an unknown key: nothing changed.
    expect(await capture(seeded, { phone: "0034 600 111 222", name: " Ana ", email: " Ana.Perez@Example.com", ignored: 1 }, conversationId)).toEqual({
      saved: true,
      created: false,
    });
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(1);
    expect(await row(first.id)).toMatchObject({ revision: 1, email_norm: "ana.perez@example.com" });

    expect(await capture(seeded, { ...visitor, email: "ana.perez@example.com" }, conversationId)).toEqual({ saved: true, created: false });
    expect(await row(first.id)).toMatchObject({ revision: 2 });
    await capture(seeded, { ...visitor, email: "ana.perez@example.com" }, conversationId);
    expect(await row(first.id)).toMatchObject({ revision: 2 });
    // Left out, the phone stays; blank, it goes.
    await capture(seeded, { email: "ana.perez@example.com", name: "Ana" }, conversationId);
    expect(await row(first.id)).toMatchObject({ revision: 2, phone_norm: "+34600111222" });
    await capture(seeded, { phone: "" }, conversationId);
    expect(await row(first.id)).toMatchObject({ revision: 3, phone_norm: null, data: { email: "ana.perez@example.com", name: "Ana" } });
    const audit = (await auditFor({ type: "lead", id: first.id }, { limit: 10 })).items.toReversed();
    expect(audit.map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["leads.capture", ["email", "name", "phone"]],
      ["leads.update", ["email"]],
      ["leads.update", ["phone"]],
    ]);
    expect(audit[0]?.actor).toEqual({ type: "system", id: "leads" });
    expect(JSON.stringify(audit)).not.toMatch(/ana|example\.com/i);
  });

  it("keeps what a correction leaves out, in the lead and in its delivery, and clears an optional field only when it is given blank", async () => {
    reset();
    const seeded = await seedBot();
    const conversationId = await openConversation(seeded);
    await capture(seeded, { ...visitor, note: "Call me in the morning" }, conversationId);
    const lead = await leadOf(seeded);
    const data = async () => (await leadOf(seeded)).data;

    expect(await capture(seeded, { email: "ana2@example.com" }, conversationId)).toEqual({ saved: true, created: false });
    expect(await data()).toEqual({ email: "ana2@example.com", name: "Ana", phone: "+34600111222", note: "Call me in the morning" });
    expect(await row(lead.id)).toMatchObject({ revision: 2, email_norm: "ana2@example.com", phone_norm: "+34600111222" });

    // The required email is already saved: a correction of another field does not need it.
    expect(await capture(seeded, { phone: "+34 600 333 444" }, conversationId)).toEqual({ saved: true, created: false });
    expect(await capture(seeded, { note: " " }, conversationId)).toEqual({ saved: true, created: false });
    const corrected = { email: "ana2@example.com", name: "Ana", phone: "+34600333444" };
    expect(await data()).toEqual(corrected);
    expect(await row(lead.id)).toMatchObject({ revision: 4, phone_norm: "+34600333444" });
    await deliver(lead.id);
    expect(received).toHaveLength(1);
    expect(received[0]?.body).toHaveProperty("lead.fields", corrected);

    // A required field cannot be cleared, and a refused correction changes nothing.
    expect(await capture(seeded, { email: "", name: "Ana M." }, conversationId)).toEqual({ saved: false, errors: { email: "required" } });
    expect(await capture(seeded, { phone: "600 333 444" }, conversationId)).toEqual({ saved: false, errors: { phone: "invalid" } });
    expect(await data()).toEqual(corrected);
    expect(await row(lead.id)).toMatchObject({ revision: 4 });
  });

  it("queues one delivery with the lead's id alone, after a delay, when the webhook is on", async () => {
    const seeded = await seedBot();
    const conversationId = await openConversation(seeded);
    await capture(seeded, visitor, conversationId);
    const lead = await leadOf(seeded);
    expect(lead.delivery).toBe("pending");
    const [job, ...rest] = await jobsOf(lead.id);
    expect(rest).toEqual([]);
    expect(job?.data).toEqual({ leadId: lead.id });
    expect(Number(job?.delay_seconds)).toBeGreaterThanOrEqual(59);
  });

  it("marks a contact of a test conversation as a test, and queues its delivery like any other (LED-D22)", async () => {
    const seeded = await seedBot();
    const conversationId = (await openSession({ clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "es", test: true })).conversationId;
    await captureLead({ botId: seeded.botId, conversationId, appearanceId: seeded.appearanceId, language: "es", fields: visitor, test: true });
    const lead = await leadOf(seeded);
    expect(lead).toMatchObject({ test: true, delivery: "pending" });
    expect(await leadOf(seeded, seeded.client)).toMatchObject({ test: true });
    expect(await getLead(seeded.client, lead.id)).toMatchObject({ test: true });
    expect(await jobsOf(lead.id)).toHaveLength(1);
    // A correction keeps it a test, whatever the later call says.
    await captureLead({ botId: seeded.botId, conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
    expect(await row(lead.id)).toMatchObject({ test: true, revision: 2 });

    await capture(seeded);
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).items.map((item) => item.test).toSorted()).toEqual([false, true]);
  });

  it("merges corrections made while the delivery is queued into one job that sends the latest revision", async () => {
    reset();
    const seeded = await seedBot();
    const conversationId = await openConversation(seeded);
    await capture(seeded, visitor, conversationId);
    const lead = await leadOf(seeded);
    await capture(seeded, { ...visitor, name: "Ana María" }, conversationId);
    await capture(seeded, { ...visitor, name: "Ana M." }, conversationId);
    expect(await row(lead.id)).toMatchObject({ revision: 3, delivery: "pending" });
    expect(await jobsOf(lead.id)).toHaveLength(1);

    await deliverLead({ leadId: lead.id }, { retryCount: 0, retryLimit });
    expect(received).toHaveLength(1);
    expect(received[0]?.headers["idempotency-key"]).toBe(`${lead.id}:3`);
    expect(received[0]?.body).toMatchObject({ event: "lead.created", lead: { revision: 3, fields: { name: "Ana M." } } });
  });

  it("queues a new job for a correction that arrives while a delivery runs, and that job sends the new revision", async () => {
    reset();
    const seeded = await seedBot();
    const conversationId = await openConversation(seeded);
    await capture(seeded, visitor, conversationId);
    const lead = await leadOf(seeded);
    // The first job is picked up by a worker: it holds the active slot, and the queued one is free again.
    await getDb().execute(sql`update pgboss.job set state = 'active', started_on = now() where name = ${deliverLeadJob.name} and singleton_key = ${lead.id}`);
    await capture(seeded, { ...visitor, name: "Ana María" }, conversationId);
    await capture(seeded, { ...visitor, name: "Ana M." }, conversationId);
    const states = [...(await getDb().execute<{ state: string }>(sql`select state from pgboss.job where name = ${deliverLeadJob.name} and singleton_key = ${lead.id} order by state`))];
    expect(states.map((job) => job.state).toSorted()).toEqual(["active", "created"]);

    // Both corrections merged into the one new job; when it runs it sends the latest revision.
    await deliver(lead.id);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers["idempotency-key"]).toBe(`${lead.id}:3`);
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 3 });
  });

  it("is not found for an unknown bot and conflicts when a conversation belongs to another bot", async () => {
    const seeded = await seedBot({ webhook: false });
    await expect(captureLead({ botId: randomUUID(), conversationId: randomUUID(), appearanceId: randomUUID(), language: "es", fields: visitor })).rejects.toThrow(NotFoundError);
    await expect(captureLead({ botId: "x", conversationId: randomUUID(), appearanceId: randomUUID(), language: "es", fields: visitor })).rejects.toThrow(NotFoundError);
    expect(await fieldsOf(captureLead({ botId: seeded.botId, conversationId: "x", appearanceId: seeded.appearanceId, language: "xx yy", fields: visitor }))).toEqual({
      conversationId: "invalid",
      language: "invalid",
    });
    const other = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    await capture(seeded, visitor, conversationId);
    await expect(capture(other, visitor, conversationId)).rejects.toThrow(new ConflictError("conversation_taken"));
  });

  it("keeps the lead when its conversation goes away: it has no key to conversations", async () => {
    const seeded = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    await capture(seeded, visitor, conversationId);
    await deleteConversation(admin, conversationId);
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(1);
  });

  it("is not found for a conversation that was deleted, and neither creates nor changes a lead", async () => {
    const seeded = await seedBot({ webhook: false });
    const gone = await openConversation(seeded);
    await deleteConversation(admin, gone);
    await expect(capture(seeded, visitor, gone)).rejects.toThrow(NotFoundError);
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(0);

    const captured = await openConversation(seeded);
    await capture(seeded, visitor, captured);
    await deleteConversation(admin, captured);
    await expect(capture(seeded, { ...visitor, name: "Ana M." }, captured)).rejects.toThrow(NotFoundError);
    expect(await leadOf(seeded)).toMatchObject({ revision: 1, data: { name: "Ana" } });
  });
});

/** The connections of this database waiting for a lock: how a test knows the other side is blocked. */
const waitingForLocks = async () =>
  [...(await getDb().execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))][0]?.n;
const lockWaiters = (count: number) => vi.waitFor(async () => expect(await waitingForLocks()).toBe(count), { timeout: 5_000 });
const conversationExists = async (id: string) => [...(await getDb().execute(sql`select 1 from cnv_conversations where id = ${id}`))].length === 1;

describe("leads: a capture and a deletion of its conversation at the same time", () => {
  it("refuses the capture that arrives while the conversation is being deleted", async () => {
    const seeded = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    let outcome: Promise<unknown> | undefined;
    await getDb().transaction(async (tx) => {
      await tx.execute(sql`delete from cnv_conversations where id = ${conversationId}`);
      outcome = capture(seeded, visitor, conversationId).catch((error: unknown) => error);
      await lockWaiters(1);
    });
    expect(await outcome).toBeInstanceOf(NotFoundError);
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(0);
  });

  it("makes a deletion wait for a capture that has already seen the conversation, so the lead is there when it ends", async () => {
    const seeded = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    let captured: Promise<unknown> | undefined;
    let deleted: Promise<unknown> | undefined;
    let existedWhileHeld = false;
    await getDb()
      .transaction(async (tx) => {
        // An uncommitted lead of the same conversation stops the capture at its insert, after its check.
        await tx.execute(sql`
          insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm)
          values (${seeded.botId}, ${seeded.clientId}, ${conversationId}, ${seeded.appearanceId}, 'es', '{}'::jsonb, 'x@example.com')`);
        captured = capture(seeded, visitor, conversationId);
        await lockWaiters(1);
        deleted = deleteConversation(admin, conversationId);
        await lockWaiters(2);
        existedWhileHeld = await conversationExists(conversationId);
        tx.rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof TransactionRollbackError)) throw error;
      });
    expect(existedWhileHeld).toBe(true);
    expect(await captured).toEqual({ saved: true, created: true });
    await deleted;
    expect(await conversationExists(conversationId)).toBe(false);
    expect((await listLeads(admin, { botId: seeded.botId, limit: 5 })).total).toBe(1);
  });
});

async function pendingLead(headers: SetWebhookInput["headers"] = []) {
  reset();
  const seeded = await seedBot({ webhook: { headers } });
  await capture(seeded);
  return { seeded, lead: await leadOf(seeded) };
}
// `retryCount` is the run's place in pg-boss's retries: 0 the first, 6 (the limit) the last.
const retryLimit = deliverLeadJob.options.retryLimit;
const deliver = (leadId: string, retryCount = 0) => deliverLead({ leadId }, { retryCount, retryLimit });

describe("leads: delivery", () => {
  it("sends the body, the idempotency key and the configured headers with the secrets decrypted, and marks it delivered", async () => {
    const secret = `Bearer ${randomUUID()}`;
    const { seeded, lead } = await pendingLead([
      { name: "Authorization", value: secret, secret: true },
      { name: "X-Env", value: "prod", secret: false },
    ]);
    await deliver(lead.id);
    expect(received).toHaveLength(1);
    const [sent] = received;
    expect(sent?.headers).toMatchObject({
      "content-type": "application/json",
      "idempotency-key": `${lead.id}:1`,
      authorization: secret,
      "x-env": "prod",
    });
    const brand = [...(await getDb().execute<{ name: string }>(sql`select name from app_appearances where id = ${seeded.appearanceId}`))][0];
    const bot = [...(await getDb().execute<{ name: string }>(sql`select name from bot_bots where id = ${seeded.botId}`))][0];
    expect(sent?.body).toEqual({
      event: "lead.created",
      lead: {
        id: lead.id,
        revision: 1,
        createdAt: lead.createdAt.toISOString(),
        updatedAt: lead.updatedAt.toISOString(),
        language: "es",
        fields: { email: "Ana.Perez@Example.com", name: "Ana", phone: "+34600111222" },
      },
      bot: { id: seeded.botId, name: bot?.name },
      brand: { appearanceId: seeded.appearanceId, name: brand?.name },
      conversationId: lead.conversationId,
    });
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 1, attempts: 1, last_error_code: null });
    expect(await eventsOf(seeded.clientId)).toEqual([]);

    // The times of the delivery: the admin sees both, a client user only when it was delivered.
    const asAdmin = await getLead(admin, lead.id);
    expect(asAdmin?.deliveredAt).toBeInstanceOf(Date);
    expect(asAdmin?.lastAttemptAt).toBeInstanceOf(Date);
    const asOwner = await getLead(seeded.client, lead.id);
    expect(asOwner?.deliveredAt).toEqual(asAdmin?.deliveredAt);
    expect(Object.keys(asOwner ?? {})).not.toContain("lastAttemptAt");
  });

  it("drops an X-BubbleChat-Test header stored before the name was reserved (#11)", async () => {
    const { seeded, lead } = await pendingLead([{ name: "X-Env", value: "prod", secret: false }]);
    await getDb().execute(sql`update led_forms set headers = headers || '[{"name":"X-BubbleChat-Test","value":"1","secret":false}]'::jsonb where bot_id = ${seeded.botId}`);
    await deliver(lead.id);
    expect(received[0]?.headers["x-env"]).toBe("prod");
    expect(received[0]?.headers["x-bubblechat-test"]).toBeUndefined();
  });

  it("sends the flat body, with the same headers and key, when the webhook is set to it, and the current format wins at send time", async () => {
    const { seeded, lead } = await pendingLead([{ name: "X-Env", value: "prod", secret: false }]);
    await setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [{ name: "X-Env", value: "prod", secret: false }], enabled: true, format: "flat" });
    await deliver(lead.id);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers).toMatchObject({ "content-type": "application/json", "idempotency-key": `${lead.id}:1`, "x-env": "prod" });
    expect(received[0]?.body).toEqual({
      email: "Ana.Perez@Example.com",
      name: "Ana",
      phone: "+34600111222",
      visitor_id: lead.conversationId,
      conversation_id: lead.conversationId,
      event: "lead.created",
      revision: 1,
    });
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 1 });

    // The update is flat too, with the same rule for the event and the lead's revision.
    await captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
    await deliver(lead.id);
    expect(received[1]?.body).toMatchObject({ name: "Ana M.", event: "lead.updated", revision: 2 });
  });

  it("keeps a visitor's value when a field is named like a system key, and sends the system key as bc_…", async () => {
    reset();
    const seeded = await seedBot({ form: false });
    await defineForm(admin, seeded.botId, { enabled: true, fields: [form.fields[0]!, textField("event"), textField("revision"), textField("bc_event")] });
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: true, format: "flat" });
    const conversationId = await openConversation(seeded);
    await capture(seeded, { email: "ana@example.com", event: "wedding", revision: "B", bc_event: "mine" }, conversationId);
    const lead = await leadOf(seeded);
    await deliver(lead.id);
    expect(received[0]?.body).toEqual({
      email: "ana@example.com",
      event: "wedding",
      revision: "B",
      bc_event: "mine",
      visitor_id: conversationId,
      conversation_id: conversationId,
      bc_bc_event: "lead.created",
      bc_revision: 1,
    });
  });

  it("adds test: true after the event only for a contact of a test conversation, in both formats, and leaves a visitor's body as it was (LED-D22)", async () => {
    const { seeded, lead: visitorLead } = await pendingLead();
    const conversationId = (await openSession({ clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "es", test: true })).conversationId;
    await captureLead({ botId: seeded.botId, conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { email: "tester@example.com" }, test: true });
    const testLead = (await listLeads(admin, { botId: seeded.botId, limit: 5 })).items.find((item) => item.test);
    if (!testLead) throw new Error("no test lead");

    await deliver(visitorLead.id);
    await deliver(testLead.id);
    const [visitorBody, testBody] = received.map((sent) => sent.body);
    expect(Object.keys(visitorBody ?? {})).toEqual(["event", "lead", "bot", "brand", "conversationId"]);
    expect(Object.keys(testBody ?? {})).toEqual(["event", "test", "lead", "bot", "brand", "conversationId"]);
    expect(testBody).toMatchObject({ event: "lead.created", test: true, lead: { id: testLead.id, fields: { email: "tester@example.com" } }, conversationId });

    await setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: true, format: "flat" });
    await captureLead({ botId: seeded.botId, conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { email: "tester2@example.com" } });
    await deliver(testLead.id);
    expect(received[2]?.body).toEqual({
      email: "tester2@example.com",
      visitor_id: conversationId,
      conversation_id: conversationId,
      event: "lead.updated",
      revision: 2,
      test: true,
    });
  });

  it("sends the envelope, as before, for a bot that never chose a format", async () => {
    const { lead } = await pendingLead();
    await deliver(lead.id);
    expect(received[0]?.body).toHaveProperty("lead.fields.email", "Ana.Perez@Example.com");
    expect(received[0]?.body).not.toHaveProperty("visitor_id");
  });

  it("never sends a revision that was already delivered, and sends only the current one as an update after a correction", async () => {
    const { seeded, lead } = await pendingLead();
    await deliver(lead.id);
    await deliver(lead.id);
    expect(received).toHaveLength(1);

    await captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana María" } });
    await captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
    expect(await row(lead.id)).toMatchObject({ revision: 3, delivery: "pending", delivered_revision: 1 });
    await deliver(lead.id);
    await deliver(lead.id);
    expect(received).toHaveLength(2);
    expect(received[1]?.headers["idempotency-key"]).toBe(`${lead.id}:3`);
    expect(received[1]?.body).toMatchObject({ event: "lead.updated", lead: { revision: 3, fields: { name: "Ana M." } } });
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 3 });
  });

  it("keeps the first minutes reported for a contact: what later deliveries say, a resend by hand included, does not count again (LED-D23)", async () => {
    const { seeded, lead } = await pendingLead();
    const correct = (name: string) =>
      captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name } });
    const saying = (minutes: string) => status(200, { "X-BubbleChat-Time-Saved": minutes });
    const saved = async () => (await row(lead.id)).time_saved_minutes;

    // A value that is not valid is as good as none, and the contact is delivered all the same.
    answer = saying("abc");
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", time_saved_minutes: null });

    await correct("Ana M.");
    answer = saying("5");
    await deliver(lead.id);
    expect(await saved()).toBe(5);

    await correct("Ana María");
    answer = saying("7");
    await deliver(lead.id);
    expect(await saved()).toBe(5);

    await correct("Ana P.");
    answer = status(400);
    await deliver(lead.id);
    await resendLead(admin, lead.id);
    answer = saying("9");
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 4, time_saved_minutes: 5 });
  });

  it("keeps a correction that lands while the webhook answers: the lead stays pending with its revision, and the next delivery is an update", async () => {
    const { seeded, lead } = await pendingLead();
    answer = async (res) => {
      await captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
      res.writeHead(200).end();
    };
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "pending", delivered_revision: 1, revision: 2 });

    answer = status(200);
    await deliver(lead.id);
    expect(received).toHaveLength(2);
    expect(received[1]?.headers["idempotency-key"]).toBe(`${lead.id}:2`);
    expect(received[1]?.body).toMatchObject({ event: "lead.updated", lead: { revision: 2 } });
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 2 });
  });

  it("does not turn a lead back to pending when the webhook is switched off, or the correction could not be queued, while it was delivering", async () => {
    const off = await pendingLead();
    answer = async (res) => {
      await setWebhook(admin, off.seeded.botId, { url: webhookUrl, headers: [], enabled: false });
      await captureLead({ botId: off.seeded.botId, conversationId: off.lead.conversationId, appearanceId: off.seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
      res.writeHead(200).end();
    };
    await deliver(off.lead.id);
    // The correction found no webhook and left delivery at none: the delivery of revision 1 does not say otherwise.
    expect(await row(off.lead.id)).toMatchObject({ delivery: "none", delivered_revision: 1, revision: 2 });

    const failed = await pendingLead();
    answer = async (res) => {
      await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'enqueue_failed', revision = 2 where id = ${failed.lead.id}`);
      res.writeHead(200).end();
    };
    await deliver(failed.lead.id);
    expect(await row(failed.lead.id)).toMatchObject({ delivery: "failed", last_error_code: "enqueue_failed", delivered_revision: 1, revision: 2 });
  });

  it("writes no error and no failure over a newer revision when a retryable failure comes back after a correction", async () => {
    for (const retryCount of [0, retryLimit]) {
      const { seeded, lead } = await pendingLead();
      answer = async (res) => {
        await captureLead({ botId: seeded.botId, conversationId: lead.conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { ...visitor, name: "Ana M." } });
        res.writeHead(503).end();
      };
      // The run that sent revision 1 fails after revision 2 arrived: its retry is asked for, but nothing is written
      // for revision 2, whose own job and attempts are still to come; and on its last attempt it fails nothing.
      const outcome = await deliver(lead.id, retryCount).then(
        () => "returned",
        (error: { code: string }) => error.code,
      );
      expect(outcome).toBe(retryCount === 0 ? "http_503" : "returned");
      expect(await row(lead.id)).toMatchObject({ delivery: "pending", revision: 2, last_error_code: null });
      expect(await eventsOf(seeded.clientId)).toEqual([]);
    }
  });

  it("does nothing for a lead that is gone, malformed or not pending", async () => {
    reset();
    await deliver(randomUUID());
    await deliverLead({ leadId: "x" }, { retryCount: 0, retryLimit });
    await deliverLead({}, { retryCount: 0, retryLimit });
    const seeded = await seedBot({ webhook: false });
    await capture(seeded);
    await deliver((await leadOf(seeded)).id);
    expect(received).toHaveLength(0);
  });

  it("retries a 5xx, 408, 429 and a dropped connection by throwing, counting the attempts, and succeeds on a later one", async () => {
    const { lead } = await pendingLead();
    for (const [index, code] of [503, 408, 429].entries()) {
      answer = status(code);
      await expect(deliver(lead.id, index)).rejects.toMatchObject({ code: `http_${code}`, message: `http_${code}` });
      expect(await row(lead.id)).toMatchObject({ delivery: "pending", attempts: index + 1, last_error_code: `http_${code}` });
    }
    answer = (res) => void res.destroy();
    await expect(deliver(lead.id, 3)).rejects.toMatchObject({ code: "network" });
    answer = status(200);
    await deliver(lead.id, 4);
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered", attempts: 5, last_error_code: null });
  });

  it("ends failed, without throwing, when the last attempt fails, and records one event with codes only", async () => {
    const { seeded, lead } = await pendingLead();
    answer = status(502);
    const { logged } = await capturingLogs(async () => {
      for (let retryCount = 0; retryCount < retryLimit; retryCount++) await expect(deliver(lead.id, retryCount)).rejects.toMatchObject({ code: "http_502" });
      expect(await row(lead.id)).toMatchObject({ delivery: "pending" });
      expect(await eventsOf(seeded.clientId)).toEqual([]);
      await deliver(lead.id, retryLimit);
    });
    expect(await row(lead.id)).toMatchObject({ delivery: "failed", attempts: 7, last_error_code: "http_502" });
    expect(await eventsOf(seeded.clientId)).toEqual([
      { level: "error", code: "leads.delivery_failed", subjectType: "lead", subjectId: lead.id, data: { botId: seeded.botId, code: "http_502", attempts: 7 } },
    ]);
    expect(logged).not.toMatch(/Ana|example\.com|127\.0\.0\.1/);
    // A job that fires again for a lead that has failed sends nothing.
    const sent = received.length;
    await deliver(lead.id, retryLimit);
    expect(received).toHaveLength(sent);
  });

  it("fails at once, with no retry, on another 4xx, a redirect and a URL that is no longer allowed", async () => {
    const { seeded, lead } = await pendingLead();
    answer = status(400);
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "failed", attempts: 1, last_error_code: "http_400" });
    expect(received).toHaveLength(1);

    const redirected = await pendingLead();
    answer = status(301, { location: "http://127.0.0.1/other" });
    await deliver(redirected.lead.id);
    expect(await row(redirected.lead.id)).toMatchObject({ delivery: "failed", last_error_code: "redirect_refused" });

    // The internal host was removed after the URL was saved: the call is refused, not sent.
    const blocked = await pendingLead();
    const sent = received.length;
    await updateSettings(admin, { internalHosts: null });
    await deliver(blocked.lead.id);
    expect(await row(blocked.lead.id)).toMatchObject({ delivery: "failed", last_error_code: "invalid_url" });
    expect(received).toHaveLength(sent);

    expect(await eventsOf(seeded.clientId)).toMatchObject([{ code: "leads.delivery_failed", data: { code: "http_400" } }]);
  });

  it("marks the lead failed when the webhook was switched off or cleared after it was queued", async () => {
    const { seeded, lead } = await pendingLead();
    await setWebhook(admin, seeded.botId, { url: webhookUrl, headers: [], enabled: false });
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "failed", last_error_code: "webhook_disabled" });
    expect(received).toHaveLength(0);
  });

  it("never lets a stored header replace the content type or the idempotency key, whatever its case", async () => {
    const { seeded, lead } = await pendingLead();
    // Written around setWebhook, which refuses these names: a row from before that rule, or edited by hand.
    await getDb().execute(sql`update led_forms set headers = '[{"name":"content-type","secret":false,"value":"text/plain"},{"name":"IDEMPOTENCY-KEY","secret":false,"value":"forged"},{"name":"X-Ok","secret":false,"value":"yes"}]'::jsonb where bot_id = ${seeded.botId}`);
    await deliver(lead.id);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers["content-type"]).toBe("application/json");
    expect(received[0]?.headers["idempotency-key"]).toBe(`${lead.id}:1`);
    expect(received[0]?.headers["x-ok"]).toBe("yes");
  });

  it("fails without sending when a stored secret cannot be decrypted", async () => {
    const { lead, seeded } = await pendingLead([{ name: "X-Token", value: "token", secret: true }]);
    await getDb().execute(sql`update led_forms set headers = '[{"name":"X-Token","secret":true,"valueEnc":"v1:AAAA:AAAA:AAAA"}]'::jsonb where bot_id = ${seeded.botId}`);
    await deliver(lead.id);
    expect(await row(lead.id)).toMatchObject({ delivery: "failed", last_error_code: "secret_unreadable" });
    expect(received).toHaveLength(0);
  });

  it("records leads.delivery_slow, with the duration and ids only, for a delivery over 5 seconds", async () => {
    const { seeded, lead } = await pendingLead();
    answer = async (res) => {
      await new Promise((resolve) => setTimeout(resolve, 5_200));
      res.writeHead(200).end();
    };
    await deliver(lead.id);
    const slow = (await eventsOf(seeded.clientId)).filter((event) => event.code === "leads.delivery_slow");
    expect(slow).toEqual([{ level: "warn", code: "leads.delivery_slow", subjectType: "lead", subjectId: lead.id, data: { botId: seeded.botId, durationMs: expect.any(Number) } }]);
    expect(Number(slow[0]?.data.durationMs)).toBeGreaterThan(5_000);
    expect(await row(lead.id)).toMatchObject({ delivery: "delivered" });
  }, 20_000);
});

/** A lead whose delivery failed for good, with the job that failed it gone from the queue. */
async function failedLead() {
  const { seeded, lead } = await pendingLead();
  answer = status(400);
  await deliver(lead.id);
  await getDb().execute(sql`delete from pgboss.job where singleton_key = ${lead.id}`);
  answer = status(200);
  return { seeded, lead };
}

describe("leads: resend", () => {
  it("queues a failed delivery again once, for the admin and for the lead's client user, and the same revision goes out", async () => {
    for (const as of ["admin", "client"] as const) {
      const { seeded, lead } = await failedLead();
      const scope = as === "admin" ? admin : seeded.client;
      expect((await getLead(scope, lead.id))?.deliveryFailed).toBe(true);
      const both = await Promise.allSettled([resendLead(scope, lead.id), resendLead(scope, lead.id)]);
      expect(both.map((result) => (result.status === "rejected" ? (result.reason as ConflictError).code : "queued")).toSorted()).toEqual(["not_failed", "queued"]);
      expect(await row(lead.id)).toMatchObject({ delivery: "pending", attempts: 0, last_error_code: null, revision: 1 });
      expect((await getLead(scope, lead.id))?.deliveryFailed).toBe(false);
      expect(await jobsOf(lead.id)).toHaveLength(1);

      const audited = (await auditFor({ type: "lead", id: lead.id }, { limit: 5 })).items.filter((entry) => entry.change.action === "leads.resend");
      expect(audited).toMatchObject([{ actor: { id: scope.userId }, change: { fields: ["delivery"] }, subject: { clientId: seeded.clientId } }]);
      expect(JSON.stringify(audited)).not.toContain("example.com");

      await deliver(lead.id);
      await deliver(lead.id);
      expect(received.map((request) => request.headers["idempotency-key"])).toEqual([`${lead.id}:1`, `${lead.id}:1`]);
      expect(await row(lead.id)).toMatchObject({ delivery: "delivered", delivered_revision: 1 });
    }
  });

  it("refuses a lead that has not failed, and a failed one whose webhook is off, without queueing", async () => {
    const pending = await pendingLead();
    await getDb().execute(sql`delete from pgboss.job where singleton_key = ${pending.lead.id}`);
    await expect(resendLead(admin, pending.lead.id)).rejects.toThrow(new ConflictError("not_failed"));
    await deliver(pending.lead.id);
    await expect(resendLead(admin, pending.lead.id)).rejects.toThrow(new ConflictError("not_failed"));
    expect(await jobsOf(pending.lead.id)).toHaveLength(0);

    const none = await seedBot({ webhook: false });
    await capture(none);
    await expect(resendLead(none.client, (await leadOf(none)).id)).rejects.toThrow(new ConflictError("not_failed"));

    const off = await failedLead();
    await setWebhook(admin, off.seeded.botId, { url: webhookUrl, headers: [], enabled: false });
    await expect(resendLead(admin, off.lead.id)).rejects.toThrow(new ConflictError("webhook_disabled"));
    expect(await row(off.lead.id)).toMatchObject({ delivery: "failed", last_error_code: "http_400" });
    expect(await jobsOf(off.lead.id)).toHaveLength(0);
  });

  it("answers another client's, an unknown and a malformed id as not found, and queues nothing", async () => {
    const mine = await seedBot({ webhook: false });
    const { lead } = await failedLead();
    for (const id of [lead.id, randomUUID(), "not-a-uuid"]) await expect(resendLead(mine.client, id)).rejects.toThrow(NotFoundError);
    expect(await row(lead.id)).toMatchObject({ delivery: "failed", attempts: 1 });
    expect(await jobsOf(lead.id)).toHaveLength(0);
  });
});

describe("leads: captures at the same time", () => {
  it("make one lead of the conversation, at revision 2, with one delivery queued", async () => {
    const seeded = await seedBot();
    const conversationId = await openConversation(seeded);
    const results = await Promise.all([
      capture(seeded, { ...visitor, name: "Ana" }, conversationId),
      capture(seeded, { ...visitor, name: "Ana María" }, conversationId),
    ]);
    // Exactly one of them created it.
    expect(results).toEqual(expect.arrayContaining([{ saved: true, created: true }, { saved: true, created: false }]));
    const page = await listLeads(admin, { botId: seeded.botId, limit: 5 });
    expect(page.total).toBe(1);
    const [lead] = page.items;
    expect(await row(lead?.id ?? "")).toMatchObject({ revision: 2, delivery: "pending" });
    expect(await jobsOf(lead?.id ?? "")).toHaveLength(1);
  });

  it("merges with what the other one saved, whether it was creating the lead or changing it", async () => {
    const seeded = await seedBot({ webhook: false });
    const conversationId = await openConversation(seeded);
    let second: Promise<unknown> | undefined;
    // Both start with no lead: the second one waits at its insert, and finds the lead of the first.
    await getDb().transaction(async (tx) => {
      await tx.execute(sql`
        insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm)
        values (${seeded.botId}, ${seeded.clientId}, ${conversationId}, ${seeded.appearanceId}, 'es', '{"email":"ana@example.com","name":"Ana"}'::jsonb, 'ana@example.com')`);
      second = capture(seeded, { email: "ana2@example.com" }, conversationId);
      await lockWaiters(1);
    });
    expect(await second).toEqual({ saved: true, created: false });
    expect(await leadOf(seeded)).toMatchObject({ revision: 2, data: { email: "ana2@example.com", name: "Ana" } });

    // With the lead there, the second one waits for its row.
    await getDb().transaction(async (tx) => {
      await tx.execute(sql`update led_leads set data = data || '{"note":"Mornings"}'::jsonb where conversation_id = ${conversationId}`);
      second = capture(seeded, { phone: "+34 600 111 222" }, conversationId);
      await lockWaiters(1);
    });
    expect(await second).toEqual({ saved: true, created: false });
    expect((await leadOf(seeded)).data).toEqual({ email: "ana2@example.com", name: "Ana", phone: "+34600111222", note: "Mornings" });
  });
});

describe("leads: reads", () => {
  it("lists newest first with cursor paging, and filters by bot, appearance, delivery, email and date", async () => {
    const seeded = await seedBot({ webhook: false });
    const other = await seedBot({ webhook: false });
    for (const [index, name] of ["Ana", "Ben", "Cris"].entries()) await capture(seeded, { email: `${name.toLowerCase()}_x${index}@example.com`, name });
    await capture(other, { email: "zed@example.com" });
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listLeads(admin, { botId: seeded.botId, cursor, limit: 2 });
      expect(page.total).toBe(3);
      ids.push(...page.items.map((lead) => lead.data.name ?? ""));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(ids).toEqual(["Cris", "Ben", "Ana"]);

    const count = async (filters: Omit<ListLeadsInput, "limit" | "cursor">) => (await listLeads(admin, { ...filters, limit: 10 })).total;
    expect(await count({ botId: seeded.botId, appearanceId: seeded.appearanceId })).toBe(3);
    expect(await count({ botId: seeded.botId, appearanceId: other.appearanceId })).toBe(0);
    expect(await count({ botId: seeded.botId, q: "BEN_X1" })).toBe(1);
    expect(await count({ botId: seeded.botId, q: "_x" })).toBe(3);
    // LIKE wildcards in the search are literal.
    expect(await count({ botId: seeded.botId, q: "%" })).toBe(0);
    expect(await count({ botId: seeded.botId, q: "a_x0" })).toBe(1);
    expect(await count({ botId: seeded.botId, q: "a%x0" })).toBe(0);
    expect(await count({ botId: seeded.botId, delivery: "none" })).toBe(3);
    expect(await count({ botId: seeded.botId, delivery: "undelivered" })).toBe(3);
    expect(await count({ botId: seeded.botId, delivery: "delivered" })).toBe(0);
    expect(await count({ botId: seeded.botId, from: new Date(Date.now() + 60_000) })).toBe(0);
    expect(await count({ botId: seeded.botId, from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) })).toBe(3);
    expect(await count({ botId: seeded.botId, to: new Date(Date.now() - 60_000) })).toBe(0);
    expect(await count({ botId: "not-a-uuid" })).toBe(0);
    await expect(listLeads(admin, { limit: 5, cursor: "invalid-cursor" })).rejects.toThrow(InvalidCursorError);
  });

  it("shows a client user only its own leads, and never the error code or the attempts", async () => {
    reset();
    const mine = await seedBot();
    const theirs = await seedBot({ webhook: false });
    await capture(mine);
    await capture(theirs);
    const lead = await leadOf(mine);
    answer = status(400);
    await deliver(lead.id);

    const asAdmin = await getLead(admin, lead.id);
    expect(asAdmin).toMatchObject({ delivery: "failed", attempts: 1, lastErrorCode: "http_400", deliveredAt: null });
    expect(asAdmin?.lastAttemptAt).toBeInstanceOf(Date);
    const asOwner = await getLead(mine.client, lead.id);
    // Failed, pending and no webhook are one "undelivered" to a client user, in its data and not only on screen.
    expect(asOwner).toMatchObject({ id: lead.id, delivery: "undelivered" });
    expect(Object.keys(asOwner ?? {})).not.toEqual(expect.arrayContaining(["lastErrorCode"]));
    expect(JSON.stringify(await listLeads(mine.client, { limit: 10 }))).not.toMatch(/http_400|attempts|lastErrorCode|lastAttemptAt/);
    expect(JSON.stringify(await exportAll(mine.client, {}, { locale: "en" }))).not.toContain("http_400");
    const clientCsv = (await exportAll(mine.client, {}, { locale: "en" })).csv;
    expect(clientCsv).toContain(",Not delivered,\r\n");
    expect(clientCsv).not.toMatch(/Failed|Pending|No webhook/);
    expect((await exportAll(admin, { botId: mine.botId }, { locale: "en" })).csv).toContain(",Failed,\r\n");
    // Asking for a state it cannot see gets the undelivered: the filter tells it nothing more.
    for (const delivery of ["none", "pending", "failed"] as const) {
      expect((await listLeads(mine.client, { delivery, limit: 10 })).items.map((item) => item.delivery)).toEqual(["undelivered"]);
    }
    expect((await listLeads(mine.client, { delivery: "delivered", limit: 10 })).total).toBe(0);
    expect(JSON.stringify(await listLeads(theirs.client, { limit: 10 }))).not.toMatch(/"(none|pending|failed)"/);

    expect(await getLead(theirs.client, lead.id)).toBeNull();
    expect(await getLead(admin, "not-a-uuid")).toBeNull();
    expect((await listLeads(mine.client, { limit: 10 })).total).toBe(1);
    expect((await listLeads(mine.client, { botId: theirs.botId, limit: 10 })).total).toBe(0);
    expect((await listLeads(theirs.client, { delivery: "undelivered", limit: 10 })).total).toBe(1);
  });
});

const lines = (csv: string) => csv.replace("\uFEFF", "").split("\r\n").filter(Boolean);

describe("leads: formLabels", () => {
  it("gives the admin and the owning client the keys and labels of a form, on or off, and nothing else", async () => {
    const seeded = await seedBot({ webhook: { headers: [{ name: "Authorization", value: "Bearer abc", secret: true }] } });
    const expected = form.fields.map(({ key, labels }) => ({ key, labels: key === "email" ? emailLabels : labels }));
    expect(await formLabels(seeded.client, seeded.botId)).toEqual(expected);
    expect(await formLabels(admin, seeded.botId)).toEqual(expected);
    expect(JSON.stringify(await formLabels(seeded.client, seeded.botId))).not.toMatch(/required|type|webhook|127\.0\.0\.1|Bearer|v1:/);
    // Switched off: the agent's channel answers null, this one still names the fields.
    await defineForm(admin, seeded.botId, { ...form, enabled: false });
    expect(await formFields(seeded.botId)).toBeNull();
    expect(await formLabels(seeded.client, seeded.botId)).toEqual(expected);
  });

  it("is null for a bot the scope cannot see, an unknown one and a malformed id, and the email field for a bot without a form", async () => {
    const mine = await seedBot({ webhook: false });
    const theirs = await seedBot({ webhook: false });
    expect(await formLabels(mine.client, theirs.botId)).toBeNull();
    expect(await formLabels(mine.client, randomUUID())).toBeNull();
    expect(await formLabels(admin, "not-a-uuid")).toBeNull();
    const bare = await seedBot({ form: false });
    expect(await formLabels(bare.client, bare.botId)).toEqual([{ key: "email", labels: emailLabels }]);
  });
});

describe("leads: formLabelsOfBots", () => {
  it("gives each bot what formLabels gives it, marking the long texts, to the admin and to the owning client alike", async () => {
    const withForm = await seedBot({ webhook: false });
    const bare = await seedBot({ form: false });
    const ids = [withForm.botId, bare.botId, randomUUID(), "not-a-uuid"];

    const found = await formLabelsOfBots(admin, ids);
    expect(Object.keys(found).toSorted()).toEqual([withForm.botId, bare.botId].toSorted());
    const labels = await formLabels(admin, withForm.botId);
    // The form's one textarea.
    expect(found[withForm.botId]).toEqual(labels?.map((field) => (field.key === "note" ? { ...field, long: true } : field)));
    expect(found[bare.botId]).toEqual(await formLabels(admin, bare.botId));
    expect(await formLabelsOfBots(withForm.client, ids)).toEqual({ [withForm.botId]: found[withForm.botId] });
  });

  it("answers nothing for another client's bot or no ids, and refuses more than 200", async () => {
    const mine = await seedBot({ webhook: false });
    const theirs = await seedBot({ webhook: false });
    expect(await formLabelsOfBots(mine.client, [theirs.botId])).toEqual({});
    expect(await formLabelsOfBots(admin, [])).toEqual({});
    await expect(formLabelsOfBots(admin, Array.from({ length: 201 }, () => randomUUID()))).rejects.toThrow(InvalidInputError);
  });
});

describe("leads: export", () => {
  it("writes a column per field with its label in the locale, then date, bot, conversation, delivery and test, with the locale's separator", async () => {
    const seeded = await seedBot({ webhook: false });
    await capture(seeded, { email: "ana@example.com", name: "Ana", phone: "+34 600 111 222", note: "line 1\nline 2" });
    const lead = await leadOf(seeded);
    const bot = [...(await getDb().execute<{ name: string }>(sql`select name from bot_bots where id = ${seeded.botId}`))][0];

    const es = await exportAll(admin, { botId: seeded.botId }, { locale: "es" });
    expect(es.rowCount).toBe(1);
    expect(es.csv.startsWith("\uFEFF")).toBe(true);
    expect(lines(es.csv)[0]).toBe("Correo electrónico;Nombre;Teléfono;Nota;Fecha;Bot;Conversación;Envío;Prueba");
    expect(es.csv).toContain(`ana@example.com;Ana;+34600111222;"line 1\nline 2";${lead.createdAt.toISOString()};${bot?.name};${lead.conversationId};Sin webhook;\r\n`);

    const en = await exportAll(admin, { botId: seeded.botId }, { locale: "en" });
    expect(lines(en.csv)[0]).toBe("Email,Name,Phone,Note,Date,Bot,Conversation,Delivery,Test");
    expect(en.csv).toContain(`ana@example.com,Ana,+34600111222,"line 1\nline 2",`);
    expect(en.csv).toContain(",No webhook,\r\n");
  });

  it("keeps what the form no longer defines, under its key, after the form's columns", async () => {
    const seeded = await seedBot({ webhook: false });
    await capture(seeded, { email: "ana@example.com", name: "Ana", phone: "+34 600 111 222" });
    await defineForm(admin, seeded.botId, { enabled: true, fields: [form.fields[0]!, form.fields[1]!] });
    const { csv } = await exportAll(admin, { botId: seeded.botId }, { locale: "en" });
    expect(lines(csv)[0]).toBe("Email,Name,phone,Date,Bot,Conversation,Delivery,Test");
    expect(csv).toContain("ana@example.com,Ana,+34600111222,");
  });

  it("leaves empty the cell of a contact that lacks a field named like a property every object has", async () => {
    const seeded = await seedBot({ webhook: false });
    await capture(seeded, { email: "ana@example.com" });
    await getDb().execute(sql`update led_forms set fields = jsonb_build_array(fields->0, ${JSON.stringify(textField("constructor"))}::jsonb) where bot_id = ${seeded.botId}`);
    const { csv } = await exportAll(admin, { botId: seeded.botId }, { locale: "en" });
    expect(lines(csv)[0]).toContain("Email,constructor,Date");
    expect(lines(csv)[1]).toMatch(/^ana@example\.com,,/);
  });

  it("marks a contact of a test conversation in the last column, in the locale, and leaves it empty for a visitor's (LED-D22)", async () => {
    const seeded = await seedBot({ webhook: false });
    await capture(seeded, { email: "visitor@example.com" });
    const conversationId = (await openSession({ clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "es", test: true })).conversationId;
    await captureLead({ botId: seeded.botId, conversationId, appearanceId: seeded.appearanceId, language: "es", fields: { email: "tester@example.com" }, test: true });

    const es = lines((await exportAll(seeded.client, { botId: seeded.botId }, { locale: "es" })).csv);
    expect(es[0]?.split(";").at(-1)).toBe("Prueba");
    expect(es.find((line) => line.startsWith("tester@"))?.split(";").at(-1)).toBe("Sí");
    expect(es.find((line) => line.startsWith("visitor@"))?.split(";").at(-1)).toBe("");
    const en = lines((await exportAll(admin, { botId: seeded.botId }, { locale: "en" })).csv);
    expect(en.find((line) => line.startsWith("tester@"))?.split(",").at(-1)).toBe("Yes");
  });

  it("neutralises formulas end to end", async () => {
    const seeded = await seedBot({ webhook: false });
    await capture(seeded, { email: "ana@example.com", name: '=HYPERLINK("http://evil.example","click")', note: "@SUM(1+1)" });
    const { csv } = await exportAll(seeded.client, {}, { locale: "en" });
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv).toContain("'@SUM(1+1)");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/);
    // Nor when the spreadsheet splits by the other separator than the file's.
    await capture(seeded, { email: "eva@example.com", name: "semi;=40+2;end", note: "comma,=40+2,end" });
    expect((await exportAll(seeded.client, {}, { locale: "en" })).csv).toContain(`"semi;'=40+2;end"`);
    expect((await exportAll(seeded.client, {}, { locale: "es" })).csv).toContain(`"comma,'=40+2,end"`);
  });

  it("exports what the scope can list, with the same filters, and audits the export with filter names only", async () => {
    const mine = await seedBot({ webhook: false });
    const theirs = await seedBot({ webhook: false });
    await capture(mine, { email: "mine@example.com" });
    await capture(theirs, { email: "theirs@example.com" });
    const own = await exportAll(mine.client, {}, { locale: "en" });
    expect(own.rowCount).toBe(1);
    expect(own.csv).toContain("mine@example.com");
    expect(own.csv).not.toContain("theirs@example.com");
    expect((await exportAll(mine.client, { botId: theirs.botId }, { locale: "en" })).rowCount).toBe(0);
    expect((await exportAll(admin, { botId: theirs.botId, q: "THEIRS", delivery: "undelivered" }, { locale: "en" })).rowCount).toBe(1);
    expect((await exportAll(admin, { botId: "not-a-uuid" }, { locale: "en" })).rowCount).toBe(0);
    const own2 = (await auditFor({ type: "leads", id: mine.clientId }, { limit: 5 })).items.toReversed();
    expect(own2.map((entry) => entry.change.fields)).toEqual([[], ["botId"]]);
    expect(own2[0]).toMatchObject({ actor: { type: "user" }, change: { action: "leads.export" }, subject: { clientId: mine.clientId } });
    const filtered = (await auditFor({ type: "leads", id: theirs.botId }, { limit: 5 })).items.toReversed();
    expect(filtered.map((entry) => entry.change)).toEqual([{ action: "leads.export", fields: ["botId", "delivery", "q"] }]);
    expect(JSON.stringify(filtered)).not.toContain("THEIRS");
  });
});

describe("leads: export without a row limit", () => {
  it("writes every lead past the old 50,000 cut, newest first, in batches of a thousand", async () => {
    const seeded = await seedBot({ webhook: false });
    // The files of a run share the database: leaving 50,001 rows would slow every later admin export without filters.
    onTestFinished(async () => {
      await getDb().execute(sql`delete from led_leads where bot_id = ${seeded.botId}`);
    });
    await getDb().execute(sql`
      insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
      select ${seeded.botId}, ${seeded.clientId}, gen_random_uuid(), ${seeded.appearanceId}, 'es',
        jsonb_build_object('email', 'p' || n || '@example.com'), 'p' || n || '@example.com', now() - make_interval(secs => n)
      from generate_series(1, 50_001) as n`);
    const streamed = await exportCsv(seeded.client, {}, { locale: "en" });
    // Known before the first piece, and read in batches of a thousand: the header, then 51 pieces (the last one holds a single row).
    expect(streamed.rowCount).toBe(50_001);
    const pieces: string[] = [];
    for await (const piece of streamed.chunks) pieces.push(piece);
    expect(pieces).toHaveLength(1 + 51);
    expect(pieces.every((piece) => piece.length < 200_000)).toBe(true);
    const csv = pieces.join("");
    // The header, the rows and the final line break; the oldest lead (n = 50001) is the last row and nothing repeats.
    const rows = csv.split("\r\n");
    expect(rows).toHaveLength(50_001 + 2);
    expect(rows[1]).toContain("p1@example.com");
    expect(rows[50_001]).toContain("p50001@example.com");
    expect(new Set(rows.slice(1, -1).map((line) => line.split(",")[0])).size).toBe(50_001);
  }, 30_000);
});

describe("leads: delete", () => {
  it("deletes a lead the scope can see, audits ids only, and answers a foreign or malformed id as not found", async () => {
    const mine = await seedBot({ webhook: false });
    const theirs = await seedBot({ webhook: false });
    await capture(mine);
    await capture(theirs);
    const own = await leadOf(mine);
    const foreign = await leadOf(theirs);
    await expect(deleteLead(mine.client, foreign.id)).rejects.toThrow(NotFoundError);
    await expect(deleteLead(mine.client, "not-a-uuid")).rejects.toThrow(NotFoundError);
    await expect(deleteLead(mine.client, randomUUID())).rejects.toThrow(NotFoundError);
    await deleteLead(mine.client, own.id);
    expect(await getLead(admin, own.id)).toBeNull();
    await expect(deleteLead(mine.client, own.id)).rejects.toThrow(NotFoundError);
    const [entry] = (await auditFor({ type: "lead", id: own.id }, { limit: 5 })).items;
    expect(entry).toMatchObject({ change: { action: "leads.delete", fields: [] }, subject: { id: own.id, clientId: mine.clientId } });
    expect(JSON.stringify(entry)).not.toContain("example.com");
    await deleteLead(admin, foreign.id);
    expect(await getLead(admin, foreign.id)).toBeNull();
  });
});
