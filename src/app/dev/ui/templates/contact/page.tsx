import { ContactDetailTemplate } from "@/ui/templates/leads/ContactDetailTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { contact, formFields } from "../contacts/_sample";
import { copy } from "./_copy";

const STATES = ["delivered", "failed", "no-webhook", "client"] as const;

/** ContactDetailTemplate: ?state=delivered | failed | no-webhook (admin) | client (the failed one, as a client user sees it). */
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
        : { status: "failed" as const, lastError: "http_502", ...c.delivery.failed };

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
        // Only the admin's page has the bot's period: the sentence shows in one state only.
        deleteOn={state === "delivered" ? contact.deleteOn[ctx.lang] : undefined}
        deleteAction={noop}
        backHref={stateHref(ctx, scope, `${T}/contacts`)}
        texts={c.texts}
      />
    </ShellB>
  );
}