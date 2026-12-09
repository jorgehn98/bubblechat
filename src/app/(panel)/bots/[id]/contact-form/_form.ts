import type { DefineFormInput, FieldType, HeaderInput, SetWebhookInput, TestWebhookResult } from "@/cores/leads";
import type { Locale } from "@/platform/i18n";
import type { LeadFormTemplateProps, WebhookTestResult } from "@/ui/templates/leads/LeadFormTemplate";

import type { ErrorTarget } from "../../../_errors";

// TODO(t25): LEAD_FORM_LIMITS. The editor's limits, as the core holds them (LED-D3, LED-D5): the editor and what is read
// from a request must agree with them, and the core is the one that refuses the rest.
export const LIMITS = { fields: 12, headers: 10 };

const FIELD_TYPES = ["text", "email", "phone", "textarea"] as const satisfies readonly FieldType[];

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};

/** A checkbox or a switch posts "on" when it is on and nothing when it is off. */
const on = (formData: FormData, name: string): boolean => formData.get(name) === "on";

/**
 * The fields the editor posted, in its order. One more than the limit is read so the core can answer
 * `too_many` without a request being able to make us loop over thousands.
 */
function readFields(formData: FormData): DefineFormInput["fields"] {
  const fields: DefineFormInput["fields"] = [];
  for (let i = 0; i <= LIMITS.fields && formData.has(`fields.${i}.key`); i++) {
    const at = `fields.${i}`;
    const type = text(formData, `${at}.type`);
    fields.push({
      key: text(formData, `${at}.key`) ?? "",
      // A tampered type is not one the editor offers: it counts as the plainest one rather than as a new error.
      type: FIELD_TYPES.find((candidate) => candidate === type) ?? "text",
      required: on(formData, `${at}.required`),
      labels: { es: text(formData, `${at}.labels.es`) ?? "", en: text(formData, `${at}.labels.en`) ?? "" },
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
  for (let i = 0; i <= LIMITS.headers && formData.has(`webhook.headers.${i}.name`); i++) {
    const at = `webhook.headers.${i}`;
    const secret = on(formData, `${at}.secret`);
    const name = text(formData, `${at}.name`) ?? "";
    headers.push(secret && formData.get(`${at}.keep`) === "1" ? { name, secret } : { name, secret, value: text(formData, `${at}.value`) ?? "" });
  }
  return headers;
}

/**
 * What the editor posted, as the two commands take it. `retentionMonths` is posted too but read by
 * no one: it has no command until the purge exists (stage 3).
 */
export function readLeadForm(formData: FormData): { form: DefineFormInput; webhook: SetWebhookInput } {
  return {
    form: { enabled: on(formData, "enabled"), fields: readFields(formData) },
    webhook: { url: text(formData, "webhook.url") ?? "", headers: readHeaders(formData), enabled: on(formData, "webhook.enabled") },
  };
}

/**
 * What a refused save hands back to the editor: only the parts that reset to their defaults when the
 * form's action ends. The field and header rows keep what was typed on their own, and the headers
 * never travel back: a secret's value was only ever typed.
 */
export function echoOf({ form, webhook }: ReturnType<typeof readLeadForm>): Pick<LeadFormTemplateProps["initial"], "enabled"> & {
  webhook: { url: string; enabled: boolean };
} {
  return { enabled: form.enabled, webhook: { url: webhook.url, enabled: webhook.enabled } };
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

/** The test's answer as the editor shows it: a status and a duration, or the code. */
export function testResultOf(locale: Locale, result: TestWebhookResult): WebhookTestResult {
  if (result.ok) return { ok: true, status: String(result.status), duration: durationText(locale, result.durationMs) };
  return { ok: false, code: result.code, duration: result.durationMs === undefined ? undefined : durationText(locale, result.durationMs) };
}
