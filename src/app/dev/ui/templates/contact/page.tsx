import { dictionary } from "@/platform/i18n";
import { ContactDetailTemplate } from "@/ui/templates/leads/ContactDetailTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { contact, formFields } from "../contacts/_sample";
import { copy } from "./_copy";

const STATES = ["delivered", "failed", "no-webhook", "client", "resent"] as const;

/**
 * ContactDetailTemplate: ?state=delivered | failed | no-webhook (admin) | client (the failed one, as a client user
 * sees it) | resent (admin, queued again).
 */
export default async function ContactGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/contact`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const scope = state === "client" ? "client" : "admin";
  const delivery =
    state === "delivered"
      ? { status: "delivered" as const, ...c.delivery.delivered }
      : state === "no-webhook"
        ? { status: "none" as const }
        : { status: state === "resent" ? ("pending" as const) : ("failed" as const), lastError: "http_502", ...c.delivery.failed };

  return (
    <ShellB
      ctx={ctx}
      role={scope}
      current={scope === "client" ? "contacts" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <ContactDetailTemplate
        email={contact.email}
        captured={contact.captured[ctx.lang]}
        appearance={contact.appearance}
        language={c.language}
        fields={formFields
          .filter((f) => f.key !== "email")
          .map((f) => ({ label: f.labels[ctx.lang]!, value: contact.values[f.key] }))}
        conversationHref={stateHref(ctx, scope, `${T}/transcript`)}
        scope={scope}
        delivery={delivery}
        formHref={stateHref(ctx, undefined, `${T}/lead-form`)}
        // no-webhook keeps the card without a date: the delete button alone.
        deleteOn={state === "no-webhook" ? undefined : contact.deleteOn[ctx.lang]}
        deleteAction={noop}
        resendAction={state === "failed" || state === "client" ? noop : undefined}
        resendNotice={state === "resent" ? { tone: "success", text: dictionary(ctx.lang).leads.resend.queued } : undefined}
        backHref={stateHref(ctx, scope, `${T}/contacts`)}
        texts={c.texts}
      />
    </ShellB>
  );
}