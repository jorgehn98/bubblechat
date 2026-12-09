// The file form can post straight to a route handler: a Server Action caps its body at 1 MB.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AddDocumentDialog } from "@/ui/templates/knowledge/AddDocumentDialog";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const texts = copy.es.texts.add;

/** The opening tag of the form that holds the file input. */
function fileFormTag(html: string): string {
  const forms = [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]);
  const form = forms.find((f) => f.includes('type="file"'));
  expect(form).toBeDefined();
  return /<form[^>]*>/.exec(form!)![0];
}

describe("AddDocumentDialog file form", () => {
  it("posts multipart to the upload route, with its hidden fields", () => {
    const html = renderToStaticMarkup(
      <AddDocumentDialog upload={{ url: "/api/up?bot=b1", hidden: { bot: "b1" } }} textAction={noop} limits={{ text: 10 }} texts={texts} />,
    );
    const tag = fileFormTag(html);
    expect(tag).toContain('action="/api/up?bot=b1"');
    expect(tag).toContain('method="post"');
    // React writes the attribute as encType; HTML attribute names are case-insensitive.
    expect(tag).toMatch(/enctype="multipart\/form-data"/i);
    expect(html).toContain('<input type="hidden" name="bot" value="b1"/>');
  });

  it("keeps the Server Action variant, which posts nowhere by itself", () => {
    const html = renderToStaticMarkup(<AddDocumentDialog fileAction={noop} textAction={noop} limits={{ text: 10 }} texts={texts} />);
    const tag = fileFormTag(html);
    expect(tag).not.toMatch(/multipart\/form-data/i);
    expect(tag).not.toContain('method="post"');
  });

  it("shows the sentence of a code, or the worded message of an error with none", () => {
    const base = { upload: { url: "/u" }, textAction: noop, limits: { text: 10 }, texts };
    const coded = renderToStaticMarkup(<AddDocumentDialog {...base} error={{ mode: "file", code: "extraction_busy" }} />);
    expect(coded).toContain(texts.errors.extraction_busy);
    const worded = renderToStaticMarkup(<AddDocumentDialog {...base} error={{ mode: "file", message: "Algo falló." }} />);
    expect(worded).toContain("Algo falló.");
  });
});
