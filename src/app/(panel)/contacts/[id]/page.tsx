import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { getLocale } from "@/app/_chrome/chrome";
import { getAppearance } from "@/cores/appearances";
import { conversationClient } from "@/cores/conversations";
import { contactRetention, getLead } from "@/cores/leads";
import { dictionary } from "@/platform/i18n";
import { ContactDetailTemplate } from "@/ui/templates/leads/ContactDetailTemplate";

import { requireScope } from "../../_auth/access";
import { dateTimeFormat } from "../../_dates";
import { PanelShell } from "../../_shell/PanelShell";
import { languageName } from "../../conversations/_view";
import { deleteContactAction, resendContactAction } from "../actions";
import { deleteOn, deliveryDetails, detailFields, fieldsOf } from "../_view";

// The same null for a malformed id, an unknown one and another client's; read once per request, for the title and the page.
const readLead = cache(getLead);

/** What `resendContactAction` comes back with; any other value of the query says nothing. */
const RESEND_OUTCOMES = ["queued", "not_failed", "webhook_disabled", "enqueue_failed"] as const;

// The h1 is the contact's email: a person's data stays out of the title, which the browser keeps in its history.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireScope(), params]);
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if ((await readLead(scope, id)) === null) notFound();
  const m = dictionary(await getLocale());
  return { title: m.leads.detail.data.title };
}

export default async function ContactPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ resend?: string | string[] }> }) {
  const signed = await requireScope();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const lead = await readLead(scope, id);
  if (lead === null) notFound();
  const [appearance, forms, retention, conversationOwner, locale] = await Promise.all([
    getAppearance(scope, lead.appearanceId),
    fieldsOf(scope, [lead.botId]),
    contactRetention(scope, lead.botId),
    // Null once the conversation was deleted or purged, which the contact outlives (LED-D2): its link would be a 404.
    conversationClient(scope, lead.conversationId),
    getLocale(),
  ]);
  const m = dictionary(locale);
  const l = m.leads;
  // A "queued" stays in the address after the delivery has moved on, where it would contradict the card.
  // A client user's lead has no "pending": for them it is neither delivered nor failed.
  const queued = admin ? lead.delivery === "pending" : lead.delivery !== "delivered" && !lead.deliveryFailed;
  const outcome = RESEND_OUTCOMES.find((code) => code === query.resend && (code !== "queued" || queued));

  return (
    <PanelShell signed={signed} section={admin ? "bots" : "contacts"} path={`/contacts/${lead.id}`}>
      <ContactDetailTemplate
        email={lead.email}
        test={lead.test ? m.conversations.test : undefined}
        captured={dateTimeFormat(locale, "long").format(lead.createdAt)}
        appearance={{ name: appearance?.name ?? m.conversations.unknownAppearance, coat: appearance?.accent ?? "" }}
        language={languageName(locale, lead.language)}
        fields={detailFields(forms.get(lead.botId) ?? [], lead.data, locale)}
        conversationHref={conversationOwner === null ? undefined : `/conversations/${lead.conversationId}`}
        scope={scope.kind}
        delivery={deliveryDetails(scope.kind, lead, locale)}
        formHref={admin ? `/bots/${lead.botId}/contact-form` : undefined}
        resendAction={lead.deliveryFailed ? resendContactAction.bind(null, lead.id) : undefined}
        resendNotice={outcome && { tone: outcome === "queued" ? "success" : "danger", text: l.resend[outcome] }}
        deleteOn={retention === null ? undefined : new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(deleteOn(lead.createdAt, retention))}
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
