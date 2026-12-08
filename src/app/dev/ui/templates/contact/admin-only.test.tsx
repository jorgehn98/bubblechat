// Attempts, error codes and revisions are the admin's: a client user sees
// only whether the contact reached their system, even when the caller passes
// the admin's delivery data.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContactDetailTemplate } from "@/ui/templates/leads/ContactDetailTemplate";
import type { ContactDetailTemplateProps } from "@/ui/templates/leads/ContactDetailTemplate";

import { noop } from "../../_actions";
import { contact } from "../contacts/_sample";
import { copy } from "./_copy";

const c = copy.es;

function props(scope: "admin" | "client"): ContactDetailTemplateProps {
  return {
    email: contact.email,
    captured: "ayer 18:12",
    appearance: contact.appearance,
    language: c.language,
    fields: [{ label: c.fields.name, value: contact.values.name }],
    scope,
    delivery: { status: "failed", lastError: "http_502", ...c.delivery.failed },
    deleteOn: contact.deleteOn.es,
    deleteAction: noop,
    texts: c.texts,
  };
}

describe("ContactDetailTemplate delivery details", () => {
  it("shows the admin the attempts, the error code and the revision", () => {
    const html = renderToStaticMarkup(<ContactDetailTemplate {...props("admin")} />);
    expect(html).toContain("http_502");
    expect(html).toContain(c.texts.delivery.attempts);
    expect(html).toContain(c.delivery.failed.attempts);
    expect(html).toContain(c.texts.delivery.revision);
  });

  it("shows a client user only that it was not delivered, even with the admin's data", () => {
    const html = renderToStaticMarkup(<ContactDetailTemplate {...props("client")} />);
    expect(html).toContain(c.texts.delivery.undelivered);
    expect(html).not.toContain("http_502");
    expect(html).not.toContain(c.texts.delivery.attempts);
    expect(html).not.toContain(c.delivery.failed.attempts);
    expect(html).not.toContain(c.texts.delivery.revision);
    expect(html).not.toContain(c.texts.delivery.states.admin.failed);
  });
});