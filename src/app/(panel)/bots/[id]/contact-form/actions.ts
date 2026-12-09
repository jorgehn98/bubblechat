"use server";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { defineForm, setWebhook, testWebhook } from "@/cores/leads";
import { NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type { WebhookTestResult } from "@/ui/templates/leads/LeadFormTemplate";

import { requireAdmin } from "../../../_auth/access";
import { describePathErrors } from "../../../_errors";
import { echoOf, leadFormTarget, readLeadForm, testResultOf } from "./_form";

export type LeadFormState = {
  /** By the editor's field names (`fields.2.key`, `webhook.url`, `webhook.headers.0.value`…). */
  errors?: Partial<Record<string, string>>;
  notice?: { tone: "success" | "danger"; text: string };
  /** After a refusal: the form's parts that reset when its action ends. Never a header, never a secret. */
  values?: ReturnType<typeof echoOf>;
};

export type WebhookTestState = { test?: WebhookTestResult };

/**
 * Saves the form, then the webhook. Admin only: `botId` is bound by the page and is only an id, which
 * the core answers with NotFoundError when it is unknown, malformed or not visible. Both are tried, so
 * the refusals of both come back together; what was accepted stays saved and the notice says so.
 */
export async function saveLeadFormAction(botId: unknown, _previous: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const t = m.leads.form;
  const id = String(botId);
  const posted = readLeadForm(formData);

  const refusals: unknown[] = [];
  for (const save of [() => defineForm(scope, id, posted.form), () => setWebhook(scope, id, posted.webhook)]) {
    try {
      await save();
    } catch (error) {
      refusals.push(error);
    }
  }
  // What was saved shows even when the other part was refused.
  refresh();
  if (refusals.length === 0) return { notice: { tone: "success", text: t.saved } };

  const errors: Partial<Record<string, string>> = {};
  let form: string | undefined;
  for (const error of refusals) {
    const described = describePathErrors(m, error, leadFormTarget);
    if (described === null) throw error;
    Object.assign(errors, described.fields);
    form ??= described.form;
  }
  const partly = refusals.length < 2;
  const text = Object.keys(errors).length > 0 ? (partly ? t.savedPartly : t.saveError) : (form ?? m.errors.generic);
  return { errors, notice: { tone: "danger", text }, values: echoOf(posted) };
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
