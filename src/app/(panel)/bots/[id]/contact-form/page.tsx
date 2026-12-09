import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getForm } from "@/cores/leads";
import { dictionary, locales } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { safeWebhookHeaders } from "@/ui/templates/leads/LeadFormTemplate";

import { requireAdmin } from "../../../_auth/access";
import { PanelShell } from "../../../_shell/PanelShell";
import { LIMITS } from "./_form";
import { saveLeadFormAction, testWebhookAction } from "./actions";
import { LeadFormScreen } from "./LeadFormScreen";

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
        initial={{
          enabled: form.enabled,
          fields: form.fields,
          retentionMonths: form.retentionMonths,
          // The core already reads a secret as only "configured"; this keeps its value out of the page's props whatever it is passed.
          webhook: { url: form.webhook.url, enabled: form.webhook.enabled, headers: safeWebhookHeaders(form.webhook.headers) },
        }}
        locales={locales.map((code) => ({ code, label: code.toUpperCase() }))}
        maxFields={LIMITS.fields}
        canTest={form.webhook.url !== ""}
        texts={{ ...t.texts, back: bot.name, test: { ...t.texts.test, errors: m.leads.errors } }}
        action={saveLeadFormAction.bind(null, bot.id)}
        testAction={testWebhookAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
