"use server";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { defineForm, getForm, setWebhook, testWebhook } from "@/cores/leads";
import { InvalidInputError, NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type { WebhookTestResult } from "@/ui/templates/leads/LeadFormTemplate";

import { requireAdmin } from "../../../_auth/access";
import { describePathErrors } from "../../../_errors";
import { reentryRows } from "../tools/_form";
import { editorStateOf, leadFormTarget, readLeadForm, testResultOf, type Accepted } from "./_form";

export type LeadFormState = {
  /** By the editor's field names (`fields.2.key`, `webhook.url`, `webhook.headers.0.value`…). */
  errors?: Partial<Record<string, string>>;
  notice?: { tone: "success" | "danger"; text: string };
  /** The whole form as the editor is rebuilt from it after any save (see `editorStateOf`). Never a secret's value. */
  values?: ReturnType<typeof editorStateOf>;
};

export type WebhookTestState = { test?: WebhookTestResult };

/**
 * Saves the form, then the webhook. Admin only: `botId` is bound by the page and is only an id, which
 * the core answers with NotFoundError when it is unknown, malformed or not visible, and which is then a
 * 404 like the page's. Both are tried, so the refusals of both come back together; what was accepted
 * stays saved and the notice says so. Whatever happens, the state carries the whole form back (the
 * accepted parts as saved, the refused ones as typed), and the editor is rebuilt from it.
 */
export async function saveLeadFormAction(botId: unknown, _previous: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const t = m.leads.form;
  const id = String(botId);
  const posted = readLeadForm(formData);

  const refusals: unknown[] = [];
  let reentry = new Set<number>();
  const accepted: Accepted = { form: false, webhook: false };
  for (const [part, save] of [
    ["form", () => defineForm(scope, id, posted.form)],
    ["webhook", () => setWebhook(scope, id, posted.webhook)],
  ] as const) {
    try {
      await save();
      accepted[part] = true;
    } catch (error) {
      if (error instanceof NotFoundError) notFound();
      refusals.push(error);
      if (part === "webhook" && error instanceof InvalidInputError) reentry = reentryRows(error.fields);
    }
  }
  // What was saved shows even when the other part was refused.
  refresh();
  const values = editorStateOf(posted, await getForm(scope, id), accepted, reentry);
  if (refusals.length === 0) return { notice: { tone: "success", text: t.saved }, values };

  const errors: Partial<Record<string, string>> = {};
  let form: string | undefined;
  for (const error of refusals) {
    const described = describePathErrors(m, error, leadFormTarget);
    if (described === null) throw error;
    Object.assign(errors, described.fields);
    form ??= described.form;
  }
  // Only one of the two was refused: the other is saved, whether or not the refusal has a field to mark.
  const partly = refusals.length < 2;
  const text =
    Object.keys(errors).length > 0
      ? partly
        ? t.savedPartly
        : t.saveError
      : partly
        ? `${t.savedPartlyOnly} ${form ?? m.errors.generic}`
        : (form ?? m.errors.generic);
  return { errors, notice: { tone: "danger", text }, values };
}

/**
 * Sends the example contact to the saved webhook (admin only) and tells the status and duration, or
 * the code. It tests what is saved, not what is typed: the editor says so.
 */
export async function testWebhookAction(botId: unknown, _previous: WebhookTestState, _formData: FormData): Promise<WebhookTestState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  try {
    return { test: testResultOf(locale, await testWebhook(scope, String(botId))) };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
}
