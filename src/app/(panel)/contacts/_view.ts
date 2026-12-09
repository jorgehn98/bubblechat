import { listAppearances } from "@/cores/appearances";
import type { Bot } from "@/cores/bots";
import { formLabels, getForm, type FormField, type Lead } from "@/cores/leads";
import type { Scope } from "@/platform/domain";
import type { Locale } from "@/platform/i18n";

import { loadNames, type Names } from "../conversations/_labels";

/** The most columns of form fields the list adds after the email: more would not fit a row. */
const MAIN_COLUMNS = 2;
/** The most characters of a field's value in a list cell; the detail shows it whole. */
const CELL_CHARS = 60;

/** The names the list shows: a bot's own appearances for the admin's per-bot list, else everything the caller sees. */
export async function namesOf(scope: Scope, bot?: Bot): Promise<Names> {
  if (bot === undefined) return loadNames(scope);
  const page = await listAppearances(scope, { botId: bot.id, limit: 100 });
  return { bots: new Map([[bot.id, bot]]), appearances: new Map(page.items.map((appearance) => [appearance.id, appearance])) };
}

/** What the screens need of a form field: its key and labels, and its type when the caller may read the form. */
type LabeledField = Pick<FormField, "key" | "labels"> & { type?: FormField["type"] };

/**
 * The current form fields of each bot, for their labels. The admin reads the form itself (with the
 * types); a client user gets keys and labels from `formLabels`, which answers whether the form is on or
 * not. A bot it cannot see has no fields, and its labels are the keys.
 */
export async function fieldsOf(scope: Scope, botIds: readonly string[]): Promise<Map<string, LabeledField[]>> {
  const entries = await Promise.all(
    botIds.map(async (botId): Promise<readonly [string, LabeledField[]]> => [
      botId,
      scope.kind === "admin" ? (await getForm(scope, botId)).fields : ((await formLabels(scope, botId)) ?? []),
    ]),
  );
  return new Map(entries);
}

/** A field's label in the panel's language, or its key when the form no longer has it. */
const labelOf = (field: LabeledField, locale: Locale): string => field.labels[locale] || field.key;

/** The first fields after the email that fit a cell (no long text), over the forms of the leads shown. */
export function mainColumns(forms: readonly (readonly LabeledField[])[], locale: Locale): Array<{ key: string; label: string }> {
  const columns = new Map<string, string>();
  for (const form of forms) {
    for (const field of form) {
      if (field.key !== "email" && field.type !== "textarea" && !columns.has(field.key)) columns.set(field.key, labelOf(field, locale));
    }
  }
  return [...columns].slice(0, MAIN_COLUMNS).map(([key, label]) => ({ key, label }));
}

/** A value for a cell: blank is no data, a long one is cut. */
export function clip(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const chars = [...value];
  return chars.length > CELL_CHARS ? `${chars.slice(0, CELL_CHARS - 1).join("")}…` : value;
}

const whenText = (locale: Locale, date: Date) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(date);

/**
 * The delivery card's data: when it was delivered is for both; attempts, error, the last attempt and
 * the revision are the admin's. A client user's page gets the state and that time, whatever the lead carries.
 */
export function deliveryDetails(kind: Scope["kind"], lead: Lead, locale: Locale) {
  const deliveredAt = lead.deliveredAt ? whenText(locale, lead.deliveredAt) : undefined;
  if (kind === "client") return { status: lead.delivery, deliveredAt };
  return {
    status: lead.delivery,
    deliveredAt,
    attempts: lead.attempts?.toString(),
    lastError: lead.lastErrorCode ?? undefined,
    lastAttempt: lead.lastAttemptAt ? whenText(locale, lead.lastAttemptAt) : undefined,
    revision: String(lead.revision),
  };
}

/**
 * What the lead gave, email apart (it is the title): the form's fields in order, then any stored
 * value whose field the form no longer has, under its key (removing a field does not erase data).
 */
export function detailFields(form: readonly LabeledField[], data: Record<string, string>, locale: Locale): Array<{ label: string; value?: string }> {
  const known = form.filter((field) => field.key !== "email").map((field) => ({ key: field.key, label: labelOf(field, locale) }));
  const removed = Object.keys(data)
    .filter((key) => key !== "email" && !known.some((field) => field.key === key))
    .map((key) => ({ key, label: key }));
  return [...known, ...removed].map(({ key, label }) => ({ label, value: data[key] || undefined }));
}

/**
 * The date from which the daily purge deletes a lead: its creation plus the bot's retention, in UTC
 * months. A day the target month does not have (31 January + 1 month) goes to that month's last day,
 * as PostgreSQL's interval arithmetic does, which is what the purge uses.
 */
export function deleteOn(createdAt: Date, retentionMonths: number): Date {
  const total = createdAt.getUTCMonth() + retentionMonths;
  const year = createdAt.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const moved = new Date(createdAt);
  moved.setUTCFullYear(year, month, Math.min(createdAt.getUTCDate(), lastDay));
  return moved;
}
