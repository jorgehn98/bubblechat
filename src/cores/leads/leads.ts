import { isDeepStrictEqual } from "node:util";

import { and, count, desc, eq, gte, inArray, like, lt, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getBot, ownerOf } from "@/cores/bots";
import { holdConversation } from "@/cores/conversations";
import { record } from "@/platform/audit";
import { CSV_BOM, toCsvRecords } from "@/platform/csv";
import { containsPattern, getDb } from "@/platform/db";
import { afterCursor, cursorAt, encodeCursor, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { actorOf, ConflictError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import type { Locale } from "@/platform/i18n";

import { queueDelivery } from "./internal/delivery";
import { exportLabels } from "./internal/export-labels";
import { validateLeadData } from "./internal/lead-data";
import { DELIVERY_STATES, ledForms, ledLeads, type DeliveryState } from "./schema";

/** Rows an export holds in memory at once. */
const EXPORT_BATCH = 1_000;

export interface Lead {
  id: string;
  botId: string;
  appearanceId: string;
  conversationId: string;
  language: string;
  /** The form's fields by key, as stored. */
  data: Record<string, string>;
  /** The email as the visitor typed it. */
  email: string;
  revision: number;
  /**
   * The admin sees the four states. A client user sees only `delivered` or `undelivered`: pending,
   * failed and no webhook are one for it (LED-D10), so what it cannot act on is not in its data.
   */
  delivery: DeliveryState | "undelivered";
  createdAt: Date;
  updatedAt: Date;
  /** When the webhook accepted the latest delivered revision; null if none has been. */
  deliveredAt: Date | null;
  /** Captured in a test conversation of the panel's «Probar» view (LED-D22). */
  test: boolean;
  /** Only for the admin: a client user never gets the delivery's error code, attempt count or time of the last attempt (LED-D10). */
  attempts?: number;
  lastErrorCode?: string | null;
  lastAttemptAt?: Date | null;
}

/** `created` is true only when this call created the conversation's lead (revision 1): an update or no change is false. */
export type CaptureResult = { saved: true; created: boolean } | { saved: false; errors: Record<string, string> };

/** The key of a refusal that is not about a field: not a valid field key, so it can never collide with one. */
const FORM_ERROR_KEY = "_form";

const languageSchema = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/, "invalid").max(35, "too_long");
const idSchema = z.string().refine(isUuid, "invalid");

const captureSchema = z.strictObject({
  // Not shape-checked beyond a bound: ownerOf answers a malformed id as an unknown one.
  botId: z.string().max(128),
  conversationId: idSchema,
  appearanceId: idSchema,
  language: languageSchema,
  fields: z.record(z.string(), z.unknown()),
  /** Captured in a test conversation of the panel (LED-D22); it never changes once the lead exists. */
  test: z.boolean().default(false),
});

export type CaptureLeadInput = z.input<typeof captureSchema>;

/**
 * Saves what the visitor gave, for `agent` (which has no scope and has shown the contact notice).
 * One lead per conversation: the first call creates it (`created`), a later one with other data updates it and
 * raises its revision, and the same data does nothing. A later call corrects only the fields it gives: one left
 * out keeps its saved value, and a blank one clears an optional field (LED-D4). Only the form's fields are kept.
 * Errors are codes by field key, never values; a bot whose form is off answers `_form: "disabled"`.
 * A change queues one delivery when the webhook is on; otherwise delivery stays `none`.
 * A conversation that no longer exists is NotFoundError and nothing is written (LED-D19).
 */
export async function captureLead(input: CaptureLeadInput): Promise<CaptureResult> {
  const { botId, conversationId, appearanceId, language, fields, test } = parseInput(captureSchema, input);
  const owner = await ownerOf(botId);
  if (!owner) throw new NotFoundError();

  const outcome = await getDb().transaction(async (tx) => {
    const [form] = await tx.select().from(ledForms).where(eq(ledForms.botId, botId));
    if (!form?.enabled) return { saved: false, errors: { [FORM_ERROR_KEY]: "disabled" } } as const;
    // Before any write, and held to the commit: a turn still running may outlive its conversation, and a
    // lead written after the deletion would escape an erasure. A delete that comes now waits, and finds the lead.
    if (!(await holdConversation(tx, conversationId))) throw new NotFoundError();

    const webhookOn = form.webhookEnabled && form.webhookUrl !== null;
    const delivery = webhookOn ? ("pending" as const) : ("none" as const);
    const system = { type: "system", id: "leads" } as const;
    const lockLead = async () => (await tx.select().from(ledLeads).where(eq(ledLeads.conversationId, conversationId)).for("update"))[0];

    let existing = await lockLead();
    if (!existing) {
      const checked = validateLeadData(form.fields, fields);
      if (!checked.ok) return { saved: false, errors: checked.errors } as const;
      const [created] = await tx
        .insert(ledLeads)
        .values({
          botId,
          clientId: owner.clientId,
          conversationId,
          appearanceId,
          language,
          data: checked.data,
          emailNorm: checked.emailNorm,
          phoneNorm: checked.phoneNorm,
          delivery,
          test,
        })
        .onConflictDoNothing({ target: ledLeads.conversationId })
        .returning({ id: ledLeads.id });
      if (created) {
        await record(system, { type: "lead", id: created.id, clientId: owner.clientId }, { action: "leads.capture", fields: Object.keys(checked.data) }, tx);
        return { saved: true, created: true, queue: webhookOn ? { id: created.id, botId, clientId: owner.clientId, revision: 1 } : null } as const;
      }
      // Another capture created it meanwhile: this one is a correction of that lead.
      existing = await lockLead();
    }
    if (!existing || existing.botId !== botId) throw new ConflictError("conversation_taken");

    // Merged under the row's lock, so two corrections at once keep each other's fields. A blank value overrides the
    // stored one and the validation then drops it, which is how an optional field is cleared.
    const checked = validateLeadData(form.fields, { ...existing.data, ...fields });
    if (!checked.ok) return { saved: false, errors: checked.errors } as const;
    if (isDeepStrictEqual(existing.data, checked.data)) return { saved: true, created: false, queue: null } as const;

    const revision = existing.revision + 1;
    await tx
      .update(ledLeads)
      .set({
        data: checked.data,
        emailNorm: checked.emailNorm,
        phoneNorm: checked.phoneNorm,
        revision,
        delivery,
        attempts: 0,
        lastErrorCode: null,
        updatedAt: new Date(),
      })
      .where(eq(ledLeads.id, existing.id));
    const changed = [...new Set([...Object.keys(existing.data), ...Object.keys(checked.data)])].filter(
      (key) => existing.data[key] !== checked.data[key],
    );
    await record(system, { type: "lead", id: existing.id, clientId: owner.clientId }, { action: "leads.update", fields: changed }, tx);
    return { saved: true, created: false, queue: webhookOn ? { id: existing.id, botId, clientId: owner.clientId, revision } : null } as const;
  });

  if (!outcome.saved) return outcome;
  // After the commit: the job must find the row, and a queue failure must not undo the lead.
  if (outcome.queue) await queueDelivery(outcome.queue);
  return { saved: true, created: outcome.created };
}

// ------------------------------------------------------------------------------------------------ reads

const dateSchema = z
  .union([z.date(), z.string().max(40)])
  .transform((value) => (value instanceof Date ? value : new Date(value)))
  .refine((date) => !Number.isNaN(date.getTime()), "invalid");

const filterShape = {
  // Not shape-checked here: a malformed id gets the empty page of an unknown one.
  botId: z.string().max(128).optional(),
  appearanceId: z.string().max(128).optional(),
  delivery: z.enum([...DELIVERY_STATES, "undelivered"]).optional(),
  /** Inclusive. */
  from: dateSchema.optional(),
  /** Exclusive. */
  to: dateSchema.optional(),
  /** Part of the email, in any case. */
  q: z.string().trim().max(254, "too_long").optional(),
};

const listSchema = z.strictObject({ ...filterShape, cursor: z.string().max(512).optional(), limit: pageLimitSchema });
const exportSchema = z.strictObject(filterShape);

export type ListLeadsInput = z.input<typeof listSchema>;
export type LeadFilters = z.input<typeof exportSchema>;

const baseColumns = {
  id: ledLeads.id,
  botId: ledLeads.botId,
  appearanceId: ledLeads.appearanceId,
  conversationId: ledLeads.conversationId,
  language: ledLeads.language,
  data: ledLeads.data,
  emailNorm: ledLeads.emailNorm,
  revision: ledLeads.revision,
  delivery: ledLeads.delivery,
  deliveredAt: ledLeads.deliveredAt,
  test: ledLeads.test,
  createdAt: ledLeads.createdAt,
  updatedAt: ledLeads.updatedAt,
};

// The error code, the attempts and the time of the last attempt are not selected for a client user, so the read model cannot leak them.
const columnsFor = (scope: Scope) =>
  scope.kind === "admin"
    ? { ...baseColumns, attempts: ledLeads.attempts, lastErrorCode: ledLeads.lastErrorCode, lastAttemptAt: ledLeads.lastAttemptAt }
    : baseColumns;

type LeadRow = Omit<Lead, "email" | "delivery"> & { emailNorm: string; delivery: DeliveryState };

/** What the scope may know of a delivery state: the client's is delivered or not (LED-D10). */
const visibleDelivery = (scope: Scope, state: DeliveryState): Lead["delivery"] =>
  scope.kind === "admin" ? state : state === "delivered" ? "delivered" : "undelivered";

function toLead(scope: Scope, { emailNorm, ...row }: LeadRow): Lead {
  return { ...row, delivery: visibleDelivery(scope, row.delivery), email: row.data.email ?? emailNorm };
}

type Filters = z.infer<typeof exportSchema>;

/** The WHERE of a read, or null when a filter names an id that cannot exist (the answer is then empty). */
function whereOf(scope: Scope, filters: Filters): { where: SQL | undefined } | null {
  const { botId, appearanceId, delivery, from, to, q } = filters;
  if ((botId !== undefined && !isUuid(botId)) || (appearanceId !== undefined && !isUuid(appearanceId))) return null;
  const search = q?.toLowerCase();
  // A client user filtering by a state it cannot see gets the undelivered, so the filter tells it nothing more.
  const state = scope.kind === "client" && delivery !== undefined && delivery !== "delivered" ? "undelivered" : delivery;
  return {
    where: and(
      scope.kind === "client" ? eq(ledLeads.clientId, scope.clientId) : undefined,
      botId === undefined ? undefined : eq(ledLeads.botId, botId),
      appearanceId === undefined ? undefined : eq(ledLeads.appearanceId, appearanceId),
      state === undefined ? undefined : state === "undelivered" ? ne(ledLeads.delivery, "delivered") : eq(ledLeads.delivery, state),
      from === undefined ? undefined : gte(ledLeads.createdAt, from),
      to === undefined ? undefined : lt(ledLeads.createdAt, to),
      search ? like(ledLeads.emailNorm, containsPattern(search)) : undefined,
    ),
  };
}

/**
 * Leads, newest first: the admin sees all, a client user only its own. `delivery` also takes
 * `undelivered` (anything but delivered). Only the admin gets the four states and `attempts`, `lastErrorCode` and `lastAttemptAt`.
 */
export async function listLeads(scope: Scope, input: ListLeadsInput): Promise<Page<Lead>> {
  const { cursor, limit, ...filters } = parseInput(listSchema, input);
  const filter = whereOf(scope, filters);
  if (!filter) return { items: [], nextCursor: null, total: 0 };
  // A client user's cursor names its client, so another one cannot replay it.
  const scopeKey = scope.kind === "client" ? scope.clientId : undefined;
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ ...columnsFor(scope), cursorAt: cursorAt(ledLeads.createdAt) })
      .from(ledLeads)
      .where(and(filter.where, afterCursor(ledLeads.createdAt, ledLeads.id, cursor, scopeKey, isUuid)))
      .orderBy(desc(ledLeads.createdAt), desc(ledLeads.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(ledLeads).where(filter.where),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...row }) => toLead(scope, row), scopeKey);
}

/** The lead with that id, if the scope may see it. */
const visibleLead = (scope: Scope, id: string) => and(eq(ledLeads.id, id), scope.kind === "client" ? eq(ledLeads.clientId, scope.clientId) : undefined);

export type LeadDetail = Lead & {
  /** The delivery failed for good, so `resendLead` applies. With `localOnly`, all a client user learns of the state beyond LED-D10. */
  deliveryFailed: boolean;
  /** No delivery is planned: captured, or last changed, with no webhook on. It only lives in the panel. */
  localOnly: boolean;
};

/** One lead: the admin sees any, a client user only its own; anything else is null, like a missing id. */
export async function getLead(scope: Scope, id: string): Promise<LeadDetail | null> {
  if (!isUuid(id)) return null;
  const [row] = await getDb().select(columnsFor(scope)).from(ledLeads).where(visibleLead(scope, id));
  return row ? { ...toLead(scope, row), deliveryFailed: row.delivery === "failed", localOnly: row.delivery === "none" } : null;
}

/**
 * Queues a failed delivery again (LED-D20): the same job and outbound path as a new one, with the
 * attempts and the error cleared. The revision is not raised, so the receiver gets the same
 * `Idempotency-Key` and can drop it if it did receive an earlier attempt. The admin may resend any
 * lead, a client user its own; anything else is NotFoundError. `ConflictError` `not_failed` for a
 * lead in any other state, `webhook_disabled` for a failed one whose bot has no webhook on, and
 * `enqueue_failed` when the queue refused it (the lead is `failed` again).
 */
export async function resendLead(scope: Scope, id: string): Promise<void> {
  if (!isUuid(id)) throw new NotFoundError();
  const lead = await getDb().transaction(async (tx) => {
    // Locked, so of two resends at once only the first finds it failed.
    const [row] = await tx
      .select({ botId: ledLeads.botId, clientId: ledLeads.clientId, revision: ledLeads.revision, delivery: ledLeads.delivery })
      .from(ledLeads)
      .where(visibleLead(scope, id))
      .for("update");
    if (!row) throw new NotFoundError();
    if (row.delivery !== "failed") throw new ConflictError("not_failed");
    const [form] = await tx.select({ url: ledForms.webhookUrl, enabled: ledForms.webhookEnabled }).from(ledForms).where(eq(ledForms.botId, row.botId));
    if (!form?.enabled || !form.url) throw new ConflictError("webhook_disabled");
    await tx.update(ledLeads).set({ delivery: "pending", attempts: 0, lastErrorCode: null }).where(eq(ledLeads.id, id));
    await record(actorOf(scope), { type: "lead", id, clientId: row.clientId }, { action: "leads.resend", fields: ["delivery"] }, tx);
    return { id, botId: row.botId, clientId: row.clientId, revision: row.revision };
  });
  if (!(await queueDelivery(lead))) throw new ConflictError("enqueue_failed");
}

/** Deletes a lead the scope can see. Anything else, a malformed id included, is NotFoundError. */
export async function deleteLead(scope: Scope, id: string): Promise<void> {
  if (!isUuid(id)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [deleted] = await tx
      .delete(ledLeads)
      .where(and(eq(ledLeads.id, id), scope.kind === "client" ? eq(ledLeads.clientId, scope.clientId) : undefined))
      .returning({ clientId: ledLeads.clientId });
    if (!deleted) throw new NotFoundError();
    await record(actorOf(scope), { type: "lead", id, clientId: deleted.clientId }, { action: "leads.delete", fields: [] }, tx);
  });
}

export interface LeadsExport {
  rowCount: number;
  /**
   * The CSV in pieces (UTF-8 with BOM, CRLF, formulas neutralised, the separator of the locale): the
   * header, then the rows in batches read as the pieces are taken, so the export never holds more
   * than a batch. Taken once; stop taking it and nothing more is read.
   */
  chunks: AsyncGenerator<string, void, void>;
}

/**
 * The leads a listing with the same filters would show, as a CSV for spreadsheets: a column per form
 * field (its label in the panel locale), then the keys of stored data no current form defines
 * (headed by the key, so the export has what the detail screen shows), then date, bot, conversation,
 * delivery and whether it came from a test conversation (LED-D22). There is no row limit: every lead the filters match is written. The count and the columns
 * are read first; the export is audited before it starts. Someone who can list a lead can export it, and no one else.
 */
export async function exportCsv(scope: Scope, input: LeadFilters, { locale }: { locale: Locale }): Promise<LeadsExport> {
  const filters = parseInput(exportSchema, input);
  const labels = exportLabels[locale];
  const filter = whereOf(scope, filters);
  const db = getDb();
  const [totalRow] = filter ? await db.select({ total: count() }).from(ledLeads).where(filter.where) : [];
  const total = totalRow?.total ?? 0;

  const [bots, keyRows] =
    filter && total > 0
      ? await Promise.all([
          db.selectDistinct({ botId: ledLeads.botId }).from(ledLeads).where(filter.where),
          db.execute<{ k: string }>(
            sql`select distinct k from ${ledLeads}, jsonb_object_keys(${ledLeads.data}) as k where ${filter.where ?? sql`true`} order by k`,
          ),
        ])
      : [[], []];
  const botIds = bots.map((row) => row.botId).toSorted();
  const [forms, names] = await Promise.all([
    botIds.length === 0 ? [] : db.select({ fields: ledForms.fields }).from(ledForms).where(inArray(ledForms.botId, botIds)).orderBy(ledForms.botId),
    Promise.all(botIds.map(async (botId) => [botId, (await getBot(scope, botId))?.name ?? ""] as const)),
  ]);
  const botNames = new Map(names);
  // The union of the forms' fields, the first form's order first: every form starts with the email.
  const columns = new Map<string, string>();
  for (const form of forms) for (const field of form.fields) if (!columns.has(field.key)) columns.set(field.key, field.labels[locale] || field.key);
  // Data a form no longer defines stays in the lead, so it stays in the export, under its key.
  for (const { k } of keyRows) if (!columns.has(k)) columns.set(k, k);

  // The visitor writes these values and the reader's spreadsheet may expect the other separator (LED-D11).
  const options = { delimiter: locale === "es" ? ";" : ("," as const), neutralizeInner: true } as const;
  const header = [...columns.values(), labels.date, labels.bot, labels.conversation, labels.delivery, labels.test];
  const deliveryText = (state: DeliveryState) => (scope.kind === "admin" ? labels.states[state] : state === "delivered" ? labels.states.delivered : labels.undelivered);

  async function* chunks(): AsyncGenerator<string, void, void> {
    yield CSV_BOM + toCsvRecords([header], options);
    if (!filter) return;
    let cursor: string | undefined;
    // Keyset paging on (created_at, id), the order of the listing: each batch starts where the last ended, until one comes up short.
    for (;;) {
      const batch = await db
        .select({ ...baseColumns, cursorAt: cursorAt(ledLeads.createdAt) })
        .from(ledLeads)
        .where(and(filter.where, afterCursor(ledLeads.createdAt, ledLeads.id, cursor, undefined, isUuid)))
        .orderBy(desc(ledLeads.createdAt), desc(ledLeads.id))
        .limit(EXPORT_BATCH);
      const last = batch.at(-1);
      if (!last) return;
      yield toCsvRecords(
        batch.map((row) => [
          ...[...columns.keys()].map((key) => (Object.hasOwn(row.data, key) ? row.data[key]! : "")),
          row.createdAt.toISOString(),
          botNames.get(row.botId) ?? "",
          row.conversationId,
          deliveryText(row.delivery),
          row.test ? labels.isTest : "",
        ]),
        options,
      );
      if (batch.length < EXPORT_BATCH) return;
      cursor = encodeCursor({ at: last.cursorAt, id: last.id });
    }
  }

  await record(
    actorOf(scope),
    scope.kind === "client"
      ? { type: "leads", id: scope.clientId, clientId: scope.clientId }
      : { type: "leads", id: filters.botId && isUuid(filters.botId) ? filters.botId : "all" },
    { action: "leads.export", fields: Object.entries(filters).filter(([, value]) => value !== undefined).map(([name]) => name) },
  );
  return { rowCount: total, chunks: chunks() };
}
