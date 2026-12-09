// Attempts, error codes, revisions and the form editor are the admin's: a
// client user sees only whether the contact reached their system, even when
// the caller passes the admin's delivery data or the editor's link.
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
    expect(html).toContain(contact.deleteOn.es);
    expect(html).not.toContain("http_502");
    expect(html).not.toContain(c.texts.delivery.attempts);
    expect(html).not.toContain(c.delivery.failed.attempts);
    expect(html).not.toContain(c.texts.delivery.revision);
    expect(html).not.toContain(c.texts.delivery.states.admin.failed);
  });

  it.each([
    ["admin", "failed", true],
    ["client", "undelivered", true],
    ["admin", "pending", false],
    ["admin", "delivered", false],
    ["client", "delivered", false],
    ["admin", "none", false],
  ] as const)("offers the %s to resend a %s delivery: %s", (scope, status, offered) => {
    const html = renderToStaticMarkup(<ContactDetailTemplate {...props(scope)} delivery={{ status }} resendAction={noop} />);
    expect(html.includes(c.texts.delivery.resend.label)).toBe(offered);
  });

  it("offers the admin the form editor when there is no webhook", () => {
    const html = renderToStaticMarkup(<ContactDetailTemplate {...props("admin")} delivery={{ status: "none" }} formHref="/lead-form" />);
    expect(html).toContain(c.texts.delivery.configure);
    expect(html).toContain('href="/lead-form"');
  });

  it("never offers a client user the form editor, even with its link", () => {
    const html = renderToStaticMarkup(<ContactDetailTemplate {...props("client")} delivery={{ status: "none" }} formHref="/lead-form" />);
    expect(html).not.toContain(c.texts.delivery.configure);
    expect(html).not.toContain('href="/lead-form"');
  });
});