import { isDeepStrictEqual } from "node:util";

import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { botLanguages, getBot, ownerOf, ownersOf } from "@/cores/bots";
import { internalHosts } from "@/cores/instance";
import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";
import { headersInputSchema, OutboundError, toStoredHeadersFor, validateTargetUrl, viewHeaders, type HeaderInput, type HeaderView, type TimeSaved } from "@/platform/outbound";

import { defaultFields, defineFormSchema, missingLabels, visitorLabel, withBuiltinLabels, type DefineFormInput, type FormField } from "./internal/fields";
import { headerAad } from "./internal/headers";
import { LEAD_FORM_LIMITS } from "./internal/limits";
import { shapeBody, WEBHOOK_FORMATS, type WebhookBody, type WebhookFormat } from "./internal/body";
import { sendWebhook } from "./internal/send";
import { monthsSchema } from "./retention";
import { DEFAULT_RETENTION_MONTHS, ledForms } from "./schema";

export interface FormConfig {
  botId: string;
  enabled: boolean;
  fields: FormField[];
  retentionMonths: number;
  webhook: {
    /** Empty when none is set. */
    url: string;
    enabled: boolean;
    headers: HeaderView[];
    /** How the body is shaped; `envelope` when the bot has no form row. */
    format: WebhookFormat;
  };
}

export interface SetWebhookInput {
  /** Empty clears the webhook, which then cannot be enabled. */
  url: string;
  headers: HeaderInput[];
  enabled: boolean;
  /** Absent keeps the stored one. */
  format?: WebhookFormat;
}

/** `timeSaved`: what the response said of the minutes it saved, for the admin to check the flow; a test stores none (LED-D23). */
export type TestWebhookResult = { ok: true; status: number; durationMs: number; timeSaved: TimeSaved } | { ok: false; code: string; durationMs?: number };

const MAX_URL_CHARS = LEAD_FORM_LIMITS.urlMax;

const setWebhookSchema = z.strictObject({
  url: z.string().trim().max(MAX_URL_CHARS, "too_long"),
  headers: headersInputSchema,
  enabled: z.boolean(),
  format: z.enum(WEBHOOK_FORMATS).optional(),
});

const subject = (botId: string, clientId: string) => ({ type: "bot", id: botId, clientId });

/** The owner of a bot the scope can see; anything else, a malformed id included, is NotFoundError. */
async function visibleBot(scope: Scope, botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) throw new NotFoundError();
  return owner;
}

type FormRow = typeof ledForms.$inferSelect;

/** Runs a command on a bot's form, locked; the form is created with its defaults if the bot has none yet. */
async function withForm<T>(scope: AdminScope, botId: string, run: (tx: Executor, form: FormRow) => Promise<T>): Promise<T> {
  const { clientId } = await visibleBot(scope, botId);
  return getDb().transaction(async (tx) => {
    await tx.insert(ledForms).values({ botId, clientId, fields: [...defaultFields] }).onConflictDoNothing();
    const [form] = await tx.select().from(ledForms).where(eq(ledForms.botId, botId)).for("update");
    if (!form) throw new Error("led_forms row missing after insert");
    return run(tx, form);
  });
}

/**
 * Sets whether the contact form is on and which fields it asks. The first field is the email,
 * fixed: a form without it, or with it changed, is refused rather than completed. Every field needs a
 * label in Spanish and English and in each other language the bot offers (`fields.<i>.labels.<language>:
 * required`); the stored labels of a language it does not offer are kept for a field whose key stays (LED-D3). Admin only.
 */
export async function defineForm(scope: Scope, botId: string, input: DefineFormInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(defineFormSchema, input);
  const active = await botLanguages(botId);
  if (active === null) throw new NotFoundError();
  const missing = missingLabels(wanted.fields, active.languages);
  if (Object.keys(missing).length > 0) throw new InvalidInputError(missing);
  await withForm(scope, botId, async (tx, form) => {
    const fields = wanted.fields.map((field) => ({ ...field, labels: { ...form.fields.find((stored) => stored.key === field.key)?.labels, ...field.labels } }));
    const changed = [
      ...(wanted.enabled === form.enabled ? [] : ["enabled"]),
      ...(isDeepStrictEqual(fields, form.fields) ? [] : ["fields"]),
    ];
    if (changed.length === 0) return;
    await tx.update(ledForms).set({ enabled: wanted.enabled, fields, updatedAt: new Date() }).where(eq(ledForms.botId, botId));
    await record(actorOf(scope), subject(botId, form.clientId), { action: "leads.define_form", fields: changed }, tx);
  });
}

/**
 * Sets how many months a bot's contacts are kept, from 1 to 120 (LED-D17). Creates the bot's form,
 * switched off, if it has none yet, as the other commands do. Admin only. A change is audited with
 * the field name; setting the period the form already has writes nothing.
 */
export async function setRetention(scope: Scope, botId: string, months: number): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(monthsSchema, months);
  await withForm(scope, botId, async (tx, form) => {
    if (form.retentionMonths === wanted) return;
    await tx.update(ledForms).set({ retentionMonths: wanted, updatedAt: new Date() }).where(eq(ledForms.botId, botId));
    await record(actorOf(scope), subject(botId, form.clientId), { action: "leads.set_retention", fields: ["retentionMonths"] }, tx);
  });
}

function checkUrl(url: string, hosts: readonly string[]): string {
  try {
    return validateTargetUrl(url, hosts).href;
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    throw new InvalidInputError({ url: error.code === "blocked_address" ? "blocked_address" : "invalid" });
  }
}

/**
 * Sets the webhook: its URL (checked against the SSRF policy and the instance's internal hosts), its
 * headers, whether it is on and the shape of its body (`format`, which stays as it is when not sent).
 * A secret header's value is encrypted and never read back; one sent without a value keeps the stored
 * one, unless the URL's scheme, host or port changes: then each must be typed again
 * (`headers.<i>.value: secrets_reentry_required`). An empty URL clears the webhook and needs it off. Admin only.
 */
export async function setWebhook(scope: Scope, botId: string, input: SetWebhookInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(setWebhookSchema, input);
  if (wanted.url === "" && wanted.enabled) throw new InvalidInputError({ url: "required" });
  const url = wanted.url === "" ? null : checkUrl(wanted.url, await internalHosts());
  await withForm(scope, botId, async (tx, form) => {
    const headers = toStoredHeadersFor(url, wanted.headers, { url: form.webhookUrl, headers: form.headers }, headerAad(botId));
    const format = wanted.format ?? form.webhookFormat;
    const changed = [
      ...(url === form.webhookUrl ? [] : ["webhookUrl"]),
      ...(isDeepStrictEqual(headers, form.headers) ? [] : ["headers"]),
      ...(wanted.enabled === form.webhookEnabled ? [] : ["webhookEnabled"]),
      ...(format === form.webhookFormat ? [] : ["webhookFormat"]),
    ];
    if (changed.length === 0) return;
    await tx.update(ledForms).set({ webhookUrl: url, headers, webhookEnabled: wanted.enabled, webhookFormat: format, updatedAt: new Date() }).where(eq(ledForms.botId, botId));
    await record(actorOf(scope), subject(botId, form.clientId), { action: "leads.set_webhook", fields: changed }, tx);
  });
}

/**
 * A bot's form and webhook for the admin's editor. A bot without a row gets the defaults (the email
 * field, off, no webhook). The email field carries its built-in label for each language it has none of its
 * own for. Secret headers are only `configured`: neither their value nor their ciphertext is read out.
 */
export async function getForm(scope: Scope, botId: string): Promise<FormConfig> {
  assertAdmin(scope);
  await visibleBot(scope, botId);
  const [form] = await getDb().select().from(ledForms).where(eq(ledForms.botId, botId));
  return {
    botId,
    enabled: form?.enabled ?? false,
    fields: (form?.fields ?? defaultFields).map(withBuiltinLabels),
    retentionMonths: form?.retentionMonths ?? DEFAULT_RETENTION_MONTHS,
    webhook: { url: form?.webhookUrl ?? "", enabled: form?.webhookEnabled ?? false, headers: viewHeaders(form?.headers ?? []), format: form?.webhookFormat ?? "envelope" },
  };
}

/**
 * The keys and labels of a bot's form fields, for the screens that name a lead's data (the lists, the
 * detail, the export): the admin and a client user see them for the bots their scope sees, whether
 * the form is on or not. Nothing else of the form travels: no type, no webhook. A bot the scope cannot
 * see, an unknown one and a malformed id are all null; a bot with no form yet has the email field.
 */
export async function formLabels(scope: Scope, botId: string): Promise<Array<Pick<FormField, "key" | "labels">> | null> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) return null;
  const [form] = await getDb().select({ fields: ledForms.fields }).from(ledForms).where(eq(ledForms.botId, botId));
  return (form?.fields ?? defaultFields).map(({ key, labels }) => withBuiltinLabels({ key, labels }));
}

/** A form field as a screen names it; `type` only for the admin. */
export type LabeledField = Pick<FormField, "key" | "labels"> & { type?: FormField["type"] };

const labeledBotsSchema = z.array(z.string().max(128)).max(200, "too_many");

/**
 * The fields of several bots' forms, in one batch for a whole page of leads: per bot, what `formLabels`
 * gives a client user, plus each field's type for the admin (as `getForm` reads it). A client user only
 * gets its own bots', whatever ids it names. A bot the scope cannot see, an unknown one and a malformed
 * id are absent; a bot with no form yet has the email field.
 */
export async function formLabelsOfBots(scope: Scope, botIds: readonly string[]): Promise<Record<string, LabeledField[]>> {
  const owners = await ownersOf(parseInput(labeledBotsSchema, botIds));
  const visible = Object.keys(owners).filter((botId) => scope.kind === "admin" || owners[botId] === scope.clientId);
  if (visible.length === 0) return {};
  const rows = await getDb().select({ botId: ledForms.botId, fields: ledForms.fields }).from(ledForms).where(inArray(ledForms.botId, visible));
  const stored = new Map(rows.map((row) => [row.botId, row.fields]));
  return Object.fromEntries(
    visible.map((botId) => [
      botId,
      (stored.get(botId) ?? defaultFields).map(({ key, labels, type }) => withBuiltinLabels(scope.kind === "admin" ? { key, labels, type } : { key, labels })),
    ]),
  );
}

/**
 * The months a bot's contacts are kept, so a screen can say when one is deleted: for the admin and for a
 * client user of the bot's client, and nothing else of the form. A bot the scope cannot see, an unknown
 * one and a malformed id are all null; a bot with no form yet has the default.
 */
export async function contactRetention(scope: Scope, botId: string): Promise<number | null> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) return null;
  const [form] = await getDb().select({ months: ledForms.retentionMonths }).from(ledForms).where(eq(ledForms.botId, botId));
  return form?.months ?? DEFAULT_RETENTION_MONTHS;
}

/**
 * The fields `agent` must ask for: null when the bot has no form or it is off. Read by bot id, with no scope. Each
 * field has a label for every language the bot offers, the one the visitor sees (`visitorLabel`: its own, the
 * email's built-in one, the default language's, the English one), so the agent only reads the turn's.
 */
export async function formFields(botId: string): Promise<FormField[] | null> {
  if (!isUuid(botId)) return null;
  const [[form], active] = await Promise.all([
    getDb()
      .select({ fields: ledForms.fields })
      .from(ledForms)
      .where(and(eq(ledForms.botId, botId), eq(ledForms.enabled, true))),
    botLanguages(botId),
  ]);
  if (!form) return null;
  if (active === null) return form.fields;
  return form.fields.map((field) => ({
    ...field,
    labels: { ...field.labels, ...Object.fromEntries(active.languages.map((language) => [language, visitorLabel(field, language, active.defaultLanguage)])) },
  }));
}

const EXAMPLE_VALUES = { text: "Example text", email: "test@example.com", phone: "+34600000000", textarea: "Example message" } as const;
const EXAMPLE_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Sends an example lead (`test: true`) to the saved URL, even if the webhook is off, with the headers,
 * the body and the format of a real delivery. The answer is the status, the duration and the minutes the
 * response reported, or a code and the duration; never the response body. Admin only.
 */
export async function testWebhook(scope: Scope, botId: string): Promise<TestWebhookResult> {
  assertAdmin(scope);
  const { clientId } = await visibleBot(scope, botId);
  const [form, bot, hosts] = await Promise.all([
    getDb().select().from(ledForms).where(eq(ledForms.botId, botId)),
    getBot(scope, botId),
    internalHosts(),
  ]);
  const saved = form[0];
  if (!saved?.webhookUrl) return { ok: false, code: "no_webhook" };
  const now = new Date().toISOString();
  const body: WebhookBody = {
    event: "lead.created",
    test: true,
    lead: {
      id: EXAMPLE_ID,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      language: "en",
      fields: Object.fromEntries(saved.fields.map((field) => [field.key, EXAMPLE_VALUES[field.type]])),
    },
    bot: { id: botId, name: bot?.name ?? "" },
    brand: { appearanceId: EXAMPLE_ID, name: bot?.name ?? "" },
    conversationId: EXAMPLE_ID,
  };
  const result = await sendWebhook({
    botId,
    url: saved.webhookUrl,
    headers: saved.headers,
    // Revision 1, like the example's body says.
    idempotencyKey: `${EXAMPLE_ID}:1`,
    body: shapeBody(body, saved.webhookFormat),
    internalHosts: hosts,
  });
  await record(actorOf(scope), subject(botId, clientId), { action: "leads.test_webhook", fields: [] });
  return result.ok
    ? { ok: true, status: result.status, durationMs: result.durationMs, timeSaved: result.timeSaved }
    : { ok: false, code: result.code, durationMs: result.durationMs };
}
