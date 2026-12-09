import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getAppearance } from "@/cores/appearances";
import { getForm, getLead } from "@/cores/leads";
import { dictionary } from "@/platform/i18n";
import { ContactDetailTemplate } from "@/ui/templates/leads/ContactDetailTemplate";

import { requireScope } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { languageName } from "../../conversations/_view";
import { deleteContactAction } from "../actions";
import { deleteOn, deliveryDetails, detailFields, fieldsOf } from "../_view";

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireScope();
  const { id } = await params;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  // The same null for a malformed id, an unknown one and another client's.
  const lead = await getLead(scope, id);
  if (lead === null) notFound();
  const [appearance, forms, retention, locale] = await Promise.all([
    getAppearance(scope, lead.appearanceId),
    fieldsOf(scope, [lead.botId]),
    // The period is the bot's form setting, which only the admin reads: a client user gets no date.
    admin ? getForm(scope, lead.botId) : null,
    getLocale(),
  ]);
  const m = dictionary(locale);
  const l = m.leads;

  return (
    <PanelShell signed={signed} section={admin ? "bots" : "contacts"} path={`/contacts/${lead.id}`}>
      <ContactDetailTemplate
        email={lead.email}
        captured={new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(lead.createdAt)}
        appearance={{ name: appearance?.name ?? m.conversations.unknownAppearance, coat: appearance?.accent ?? "" }}
        language={languageName(locale, lead.language)}
        fields={detailFields(forms.get(lead.botId) ?? [], lead.data, locale)}
        conversationHref={`/conversations/${lead.conversationId}`}
        scope={scope.kind}
        delivery={deliveryDetails(scope.kind, lead, locale)}
        formHref={admin ? `/bots/${lead.botId}/contact-form` : undefined}
        deleteOn={
          retention === null ? undefined : new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(deleteOn(lead.createdAt, retention.retentionMonths))
        }
        deleteAction={deleteContactAction.bind(null, lead.id)}
        backHref={admin ? `/bots/${lead.botId}/contacts` : "/contacts"}
        texts={{
          ...l.detail,
          back: l.list.title,
          delivery: { ...l.detail.delivery, states: l.delivery, errors: l.errors },
        }}
      />
    </PanelShell>
  );
}
