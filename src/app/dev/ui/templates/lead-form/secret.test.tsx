// A saved webhook secret never reaches the markup. The header type has no
// value for a secret; this guards the template against a caller that sends
// one anyway (an object with an extra field type-checks when not a literal).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LeadFormTemplate } from "@/ui/templates/leads/LeadFormTemplate";
import type { WebhookHeader } from "@/ui/templates/leads/LeadFormTemplate";

import { noop } from "../../_actions";
import { formFields, webhookUrl } from "../contacts/_sample";
import { copy } from "./_copy";

const c = copy.es;
const SECRET = "Bearer s3cr3t-do-not-render";

describe("LeadFormTemplate saved secrets", () => {
  it("renders a saved secret as saved, with no value, even if a value is passed", () => {
    const leaked = { name: "Authorization", secret: true as const, value: SECRET };
    const headers: WebhookHeader[] = [leaked];
    const html = renderToStaticMarkup(
      <LeadFormTemplate
        title={c.title}
        initial={{ enabled: true, fields: formFields, retentionMonths: 24, webhook: { url: webhookUrl, enabled: true, headers } }}
        locales={[{ code: "es", label: "ES" }]}
        action={noop}
        testAction={noop}
        canTest
        texts={c.texts}
      />,
    );
    expect(html).not.toContain("s3cr3t");
    expect(html).toContain(c.texts.webhook.saved);
    expect(html).toContain('name="webhook.headers.0.keep"');
    expect(html).not.toContain('name="webhook.headers.0.value"');
  });
});