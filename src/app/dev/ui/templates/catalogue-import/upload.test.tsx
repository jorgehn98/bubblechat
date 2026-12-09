// The file step posts to a route handler when it has to carry more than a Server Function accepts
// (Next caps those bodies at 1 MB): a plain multipart form, with the page's own fields kept hidden.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CatalogueImportTemplate } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import type { CatalogueImportTemplateProps } from "@/ui/templates/catalogue/CatalogueImportTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const c = copy.es;

function render(state: CatalogueImportTemplateProps["state"], notice?: CatalogueImportTemplateProps["notice"]): string {
  return renderToStaticMarkup(
    <CatalogueImportTemplate title={c.title} catalogueHref="/catalogue" fileHref="/import" state={state} notice={notice} texts={c.texts} />,
  );
}

describe("CatalogueImportTemplate file step", () => {
  it("posts the file as multipart to the upload URL, with its hidden fields", () => {
    const html = render({ step: "file", upload: { url: "/api/catalogue/import", hidden: { bot: "b-1" } } });
    expect(html).toContain('action="/api/catalogue/import"');
    expect(html).toContain('method="post"');
    // Attribute names are case-insensitive in HTML; React writes this one as encType.
    expect(html).toMatch(/enctype="multipart\/form-data"/i);
    expect(html).toContain('<input type="hidden" name="bot" value="b-1"/>');
    expect(html).toMatch(/<input [^>]*type="file"[^>]*name="file"/);
  });

  it("goes through React with a function action, without a method or an encoding of its own", () => {
    const html = render({ step: "file", action: noop });
    expect(html).not.toMatch(/enctype=/i);
    expect(html).not.toContain('method="post"');
    expect(html).toMatch(/<input [^>]*type="file"[^>]*name="file"/);
  });

  it("explains the new file errors, with the line when the core gave one", () => {
    const html = render({ step: "file", upload: { url: "/u" }, error: { code: "unterminated_quote", line: "12" } });
    expect(html).toContain("Hay unas comillas sin cerrar a partir de la línea 12.");
    expect(render({ step: "file", upload: { url: "/u" }, error: { code: "bad_header" } })).toContain("La cabecera tiene una columna sin nombre");
  });

  it("shows the notice of a refused action above the step", () => {
    const html = render({ step: "file", upload: { url: "/u" } }, { tone: "danger", text: "Not applied." });
    expect(html).toContain("Not applied.");
    expect(html).toContain('role="alert"');
  });
});
