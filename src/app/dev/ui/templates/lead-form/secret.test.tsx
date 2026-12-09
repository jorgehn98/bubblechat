// A saved webhook secret never reaches the browser. LeadFormTemplate is a
// Server Component that hands its client editor only `safeWebhookHeaders`'
// output, so whatever the caller holds (a plain `value`, the stored
// `valueEnc`) stays on the server: the first test guards that mapping, which
// is what keeps it out of the RSC payload; the second, the rendered markup.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LeadFormTemplate, safeWebhookHeaders } from "@/ui/templates/leads/LeadFormTemplate";
import type { WebhookHeaderInput } from "@/ui/templates/leads/LeadFormTemplate";

import { noop } from "../../_actions";
import { formFields, webhookUrl } from "../contacts/_sample";
import { copy } from "./_copy";

const c = copy.es;
const SECRET = "Bearer s3cr3t-do-not-render";

// As a `led_forms` row may hold them: a secret with its value, plain and encrypted.
const stored = { name: "Authorization", secret: true, value: SECRET, valueEnc: "v1:aes-gcm:c2VjcmV0" };
const plain = { name: "X-Source", secret: false, value: "bubblechat" };
const headers: WebhookHeaderInput[] = [stored, plain];

describe("LeadFormTemplate saved secrets", () => {
  it("passes a secret on with its name only, and a plain header with its value", () => {
    expect(safeWebhookHeaders(headers)).toEqual([
      { name: "Authorization", secret: true },
      { name: "X-Source", secret: false, value: "bubblechat" },
    ]);
  });

  it("passes a pending secret (typed, then refused) on as a secret to type again, still with no value", () => {
    expect(safeWebhookHeaders([{ name: "Authorization", secret: true, pending: true, value: SECRET }])).toEqual([
      { name: "Authorization", secret: true, pending: true },
    ]);
  });

  it("renders a saved secret as saved, with no value, even if a value is passed", () => {
    const html = renderToStaticMarkup(
      <LeadFormTemplate
        title={c.title}
        retention={{ text: "24 meses", href: "/b?tab=settings" }}
        initial={{ enabled: true, fields: formFields, webhook: { url: webhookUrl, enabled: true, format: "envelope", headers } }}
        locales={[{ code: "es", label: "ES" }]}
        maxFields={12}
        action={noop}
        testAction={noop}
        canTest
        texts={c.texts}
      />,
    );
    expect(html).not.toContain("s3cr3t");
    expect(html).not.toContain("c2VjcmV0");
    expect(html).toContain(c.texts.webhook.saved);
    expect(html).toContain('name="webhook.headers.0.keep"');
    expect(html).not.toContain('name="webhook.headers.0.value"');
  });
});