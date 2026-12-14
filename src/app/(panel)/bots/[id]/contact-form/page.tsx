import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getForm, LEAD_FORM_LIMITS } from "@/cores/leads";
import { dictionary, isLocale, plural, VISITOR_LANGUAGES } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { safeWebhookHeaders } from "@/ui/templates/leads/LeadFormTemplate";

import { requireAdmin } from "../../../_auth/access";
import { PanelShell } from "../../../_shell/PanelShell";
import { saveLeadFormAction, testWebhookAction } from "./actions";
import { LeadFormScreen } from "./LeadFormScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.leads.form.title };
}

/** The contact form and the webhook of a bot. Admin only: a client user asking for it gets a 404. */
export default async function ContactFormPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireAdmin();
  const { id } = await params;
  const { scope } = signed;
  const bot = await getBot(scope, id);
  if (bot === null) notFound();
  const [form, locale] = await Promise.all([getForm(scope, bot.id), getLocale()]);
  const m = dictionary(locale);
  const t = m.leads.form;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/contact-form`}>
      <LeadFormScreen
        title={t.title}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}`}
        retention={{ text: plural(locale, m.bots.settings.retention.months, form.retentionMonths), href: `/bots/${bot.id}?tab=settings` }}
        initial={{
          enabled: form.enabled,
          fields: form.fields,
          // The core already reads a secret as only "configured"; this keeps its value out of the page's props whatever it is passed.
          webhook: { url: form.webhook.url, enabled: form.webhook.enabled, format: form.webhook.format, headers: safeWebhookHeaders(form.webhook.headers) },
        }}
        // Spanish and English always (the panel and the CSV use them), and each other language the bot offers (LED-D3).
        locales={VISITOR_LANGUAGES.filter((code) => isLocale(code) || bot.languages.includes(code)).map((code) => ({ code, label: code.toUpperCase() }))}
        maxFields={LEAD_FORM_LIMITS.maxFields}
        canTest={form.webhook.url !== ""}
        texts={{ ...t.texts, back: bot.name, test: { ...t.texts.test, errors: m.leads.errors, timeSavedHint: m.tools.editor.test.timeSavedHint } }}
        action={saveLeadFormAction.bind(null, bot.id)}
        testAction={testWebhookAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
