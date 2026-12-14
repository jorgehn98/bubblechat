import {
  LEAD_FORM_LIMITS,
  type DefineFormInput,
  type FieldType,
  type FormConfig,
  type HeaderInput,
  type SetWebhookInput,
  type TestWebhookResult,
  WEBHOOK_FORMATS,
} from "@/cores/leads";
import { dictionary, type Locale } from "@/platform/i18n";
import { VISITOR_LANGUAGES } from "@/platform/i18n/visitor-languages";
import type { LeadFormTemplateProps, WebhookHeaderInput, WebhookTestResult } from "@/ui/templates/leads/LeadFormTemplate";

import type { ErrorTarget } from "../../../_errors";
import { echoHeaders, timeSavedText } from "../tools/_form";

const FIELD_TYPES = ["text", "email", "phone", "textarea"] as const satisfies readonly FieldType[];

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};

/** A checkbox or a switch posts "on" when it is on and nothing when it is off. */
const on = (formData: FormData, name: string): boolean => formData.get(name) === "on";

/**
 * A field's labels as posted. Spanish and English always count (empty if missing); another language's only when the
 * editor posted it, which it does for the languages the bot offers (the core requires those and keeps the others' stored ones).
 */
function readLabels(formData: FormData, at: string): DefineFormInput["fields"][number]["labels"] {
  const labels: DefineFormInput["fields"][number]["labels"] = { es: text(formData, `${at}.labels.es`) ?? "", en: text(formData, `${at}.labels.en`) ?? "" };
  for (const code of VISITOR_LANGUAGES) {
    if (code === "es" || code === "en") continue;
    const label = text(formData, `${at}.labels.${code}`);
    if (label !== undefined) labels[code] = label;
  }
  return labels;
}

/**
 * The fields the editor posted, in its order. One more than the limit is read so the core can answer
 * `too_many` without a request being able to make us loop over thousands.
 */
function readFields(formData: FormData): DefineFormInput["fields"] {
  const fields: DefineFormInput["fields"] = [];
  for (let i = 0; i <= LEAD_FORM_LIMITS.maxFields && formData.has(`fields.${i}.key`); i++) {
    const at = `fields.${i}`;
    const type = text(formData, `${at}.type`);
    fields.push({
      key: text(formData, `${at}.key`) ?? "",
      // A tampered type is not one the editor offers: it counts as the plainest one rather than as a new error.
      type: FIELD_TYPES.find((candidate) => candidate === type) ?? "text",
      required: on(formData, `${at}.required`),
      labels: readLabels(formData, at),
    });
  }
  return fields;
}

/**
 * The headers the editor posted. A saved secret left as it is posts `keep=1` and no value, and goes on
 * without one so the core keeps the stored secret; a replaced or new one posts its value.
 */
function readHeaders(formData: FormData): HeaderInput[] {
  const headers: HeaderInput[] = [];
  for (let i = 0; i <= LEAD_FORM_LIMITS.maxHeaders && formData.has(`webhook.headers.${i}.name`); i++) {
    const at = `webhook.headers.${i}`;
    const secret = on(formData, `${at}.secret`);
    const name = text(formData, `${at}.name`) ?? "";
    headers.push(secret && formData.get(`${at}.keep`) === "1" ? { name, secret } : { name, secret, value: text(formData, `${at}.value`) ?? "" });
  }
  return headers;
}

/**
 * What the editor posted, as the two commands take it. The contacts' retention is not in the form: it is
 * changed in the bot's Ajustes tab, the one place that writes it.
 */
export function readLeadForm(formData: FormData): { form: DefineFormInput; webhook: SetWebhookInput } {
  return {
    form: { enabled: on(formData, "enabled"), fields: readFields(formData) },
    webhook: {
      url: text(formData, "webhook.url") ?? "",
      headers: readHeaders(formData),
      enabled: on(formData, "webhook.enabled"),
      // A tampered or missing format is not one the editor offers: the stored one stays, as for any caller that sends none.
      format: WEBHOOK_FORMATS.find((candidate) => candidate === text(formData, "webhook.format")),
    },
  };
}

/** What each of the two commands of a save did: true when the core accepted it. */
export type Accepted = { form: boolean; webhook: boolean };

/**
 * What the editor shows after a save, whatever its outcome: the whole form, so the editor can be
 * rebuilt from it (React resets a form once its action ends, and a rebuilt editor is the only one
 * that shows what was typed, selects and checkboxes included). Each part comes from where it is true:
 * a part the core accepted, from what it now holds (`current`, which has its secrets as only saved);
 * a part it refused, from what was posted, minus every secret's value (the admin types it again).
 * `reentry` are the header rows whose stored secret the host change dropped (see `echoHeaders`).
 */
export function editorStateOf(
  posted: ReturnType<typeof readLeadForm>,
  current: FormConfig,
  accepted: Accepted,
  reentry: ReadonlySet<number> = new Set(),
): LeadFormTemplateProps["initial"] {
  return {
    enabled: accepted.form ? current.enabled : posted.form.enabled,
    fields: accepted.form ? current.fields : posted.form.fields,
    webhook: accepted.webhook
      ? {
          url: current.webhook.url,
          enabled: current.webhook.enabled,
          format: current.webhook.format,
          headers: current.webhook.headers.map((h): WebhookHeaderInput => (h.secret ? { name: h.name, secret: true } : { name: h.name, secret: false, value: h.value })),
        }
      : {
          url: posted.webhook.url,
          enabled: posted.webhook.enabled,
          // What was typed; the stored one when none was posted (nothing was saved to disagree with it).
          format: posted.webhook.format ?? current.webhook.format,
          headers: echoHeaders(posted.webhook.headers, reentry),
        },
  };
}

/**
 * Where a path of the core's refusal shows in the editor (its error names), and the wording of the
 * dictionary's `errors.fields` that applies. A path the editor has no place for (the email row,
 * which it fixes; a count; the type of a field) goes to the form-level text.
 */
export function leadFormTarget(path: string): ErrorTarget | undefined {
  const [head, index, field, language] = path.split(".");
  if (head === "url") return { key: "webhook.url", wording: "webhookUrl" };
  if (head === "fields" && field === "key") return { key: `fields.${index}.key`, wording: "leadKey" };
  if (head === "fields" && field === "labels" && language !== undefined) return { key: `fields.${index}.labels.${language}`, wording: "leadLabel" };
  if (head === "headers" && field === "name") return { key: `webhook.headers.${index}.name`, wording: "headerName" };
  if (head === "headers" && field === "value") return { key: `webhook.headers.${index}.value`, wording: "headerValue" };
  return undefined;
}

/** "312 ms", or seconds with one decimal from a second up ("1,8 s"). */
export function durationText(locale: Locale, ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}

/** The test's answer as the editor shows it: a status, a duration and the time saved, or the code. */
export function testResultOf(locale: Locale, result: TestWebhookResult): WebhookTestResult {
  if (result.ok) {
    return { ok: true, status: String(result.status), duration: durationText(locale, result.durationMs), timeSaved: timeSavedText(dictionary(locale), locale, result.timeSaved) };
  }
  return { ok: false, code: result.code, duration: result.durationMs === undefined ? undefined : durationText(locale, result.durationMs) };
}
