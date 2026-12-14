import { LeadFormTemplate } from "@/ui/templates/leads/LeadFormTemplate";
import type { LeadFormTemplateProps, WebhookHeader } from "@/ui/templates/leads/LeadFormTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { formFields, webhookUrl } from "../contacts/_sample";
import { copy } from "./_copy";

/** The editor is admin only: there is no client view. */
const ROLE = "admin";
const STATES = ["default", "empty", "secret-saved", "test-ok", "test-error", "errors"] as const;

const plainHeader: WebhookHeader = { name: "X-Source", secret: false, value: "bubblechat" };
// As the core reads it back: a name and "there is a secret", never the value.
const savedSecret: WebhookHeader = { name: "Authorization", secret: true };

/**
 * LeadFormTemplate (admin only): ?state=default | empty (email only, no webhook) |
 * secret-saved | test-ok | test-error | errors (field validation).
 */
export default async function LeadFormGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/lead-form`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const empty = state === "empty";
  const withSecret = state === "secret-saved" || state === "test-ok" || state === "test-error";

  const fields =
    state === "errors"
      ? formFields.map((f, i) =>
          i === 1 ? { ...f, labels: { es: f.labels.es! } } : i === 3 ? { ...f, key: "Empresa " } : f,
        )
      : formFields;

  const initial: LeadFormTemplateProps["initial"] = empty
    ? { enabled: false, fields: [formFields[0]!], webhook: { url: "", enabled: false, format: "envelope", headers: [] } }
    : {
        enabled: true,
        fields,
        webhook: {
          url: state === "errors" ? webhookUrl.replace("https:", "http:") : webhookUrl,
          enabled: true,
          format: "envelope",
          headers: withSecret ? [savedSecret, plainHeader] : [plainHeader],
        },
      };

  return (
    <ShellB
      ctx={ctx}
      role={ROLE}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <LeadFormTemplate
        // A new state remounts the editor with its own initial values.
        key={state}
        title={c.title}
        subtitle={c.subtitle}
        backHref={stateHref(ctx, "agent", `${T}/bot`)}
        initial={initial}
        retention={{ text: c.retentionValue, href: stateHref(ctx, "agent", `${T}/bot`) }}
        locales={[
          { code: "es", label: "ES" },
          { code: "en", label: "EN" },
        ]}
        maxFields={12}
        action={noop}
        testAction={noop}
        canTest={!empty}
        test={
          state === "test-ok"
            ? { ok: true, status: "200", duration: c.test.duration, timeSaved: c.test.timeSaved }
            : state === "test-error"
              ? { ok: false, code: "http_502", duration: c.test.failedDuration }
              : undefined
        }
        errors={
          state === "errors"
            ? { "fields.1.labels.en": c.errors.labelEn, "fields.3.key": c.errors.key, "webhook.url": c.errors.url }
            : undefined
        }
        formError={state === "errors" ? c.errors.formError : undefined}
        texts={c.texts}
      />
    </ShellB>
  );
}