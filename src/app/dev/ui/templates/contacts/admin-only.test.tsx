// The delivery details and the form editor are the admin's: a client user's
// list shows only "delivered or not", without the failed state or its error
// code, even when the rows carry them, and no link to set up the form. The
// template decides by `scope`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContactsListTemplate } from "@/ui/templates/leads/ContactsListTemplate";
import type { ContactsListTemplateProps } from "@/ui/templates/leads/ContactsListTemplate";

import { copy } from "./_copy";
import { appearanceOptions, leadRows } from "./_sample";

const c = copy.es;

function props(scope: "admin" | "client"): ContactsListTemplateProps {
  return {
    scope,
    // The same rows for both: the failed one carries its error code.
    rows: leadRows("es", "admin", "/contact"),
    columns: [{ key: "name", label: c.columns.name }],
    filters: { appearance: { options: appearanceOptions, value: "" }, delivery: "" },
    filterAction: "/contacts",
    texts: c.texts,
  };
}

describe("ContactsListTemplate delivery details", () => {
  it("shows the admin every delivery state and the error code", () => {
    const html = renderToStaticMarkup(<ContactsListTemplate {...props("admin")} />);
    expect(html).toContain(">Fallido<");
    expect(html).toContain("http_502");
    expect(html).toContain('value="failed"');
  });

  it("shows a client user only delivered or not, without errors, even with the same rows", () => {
    const html = renderToStaticMarkup(<ContactsListTemplate {...props("client")} />);
    expect(html).toContain(">Entregado<");
    expect(html).toContain(">Sin entregar<");
    expect(html).not.toContain(">Fallido<");
    expect(html).not.toContain(">Pendiente<");
    expect(html).not.toContain("http_502");
    expect(html).not.toContain('value="failed"');
  });

  // No contacts yet: setting up the form is the admin's job.
  const emptyAction = { href: "/lead-form", label: c.emptyAction };

  it("offers the admin the form editor when there are no contacts", () => {
    const html = renderToStaticMarkup(<ContactsListTemplate {...props("admin")} rows={[]} emptyAction={emptyAction} />);
    expect(html).toContain(c.emptyAction);
    expect(html).toContain('href="/lead-form"');
  });

  it("never offers a client user the form editor, even with the empty action", () => {
    const html = renderToStaticMarkup(<ContactsListTemplate {...props("client")} rows={[]} emptyAction={emptyAction} />);
    expect(html).toContain(c.texts.empty);
    expect(html).not.toContain(c.emptyAction);
    expect(html).not.toContain('href="/lead-form"');
  });
});