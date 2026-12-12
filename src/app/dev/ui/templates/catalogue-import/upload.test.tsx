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

const preview = (blockedNotice?: string): CatalogueImportTemplateProps["state"] => ({
  step: "preview",
  importId: "imp-1",
  file: { name: "c.csv", encoding: "UTF-8", separator: "Coma (,)", lines: "2", columns: "2" },
  fileColumns: ["referencia", "nombre"],
  refColumn: "referencia",
  counts: { inserted: "2", updated: "0", unchanged: "0", deleted: "0", ignored: "0" },
  newColumns: [],
  missingColumns: [],
  deleteAbsent: false,
  removeMissingColumns: false,
  optionsAction: noop,
  errors: [],
  sample: { columns: ["referencia", "nombre"], rows: [["A-1", "Uno"]] },
  applyAction: noop,
  blockedNotice,
});

describe("CatalogueImportTemplate preview with a blocking notice", () => {
  it("shows the notice and cannot be applied, although no line has an error", () => {
    const html = render(preview("Too many rows."));
    expect(html).toContain("Too many rows.");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Aplicar la importación/);
  });

  it("applies normally without it", () => {
    const html = render(preview());
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Aplicar la importación/);
    expect(html).toContain("Aplicar la importación");
  });
});

describe("CatalogueImportTemplate preview of a first import", () => {
  it("shows the proposed roles, «Ninguna» for a role no column got, and points to the columns dialog", () => {
    const html = render({
      step: "preview",
      importId: "imp-1",
      file: { name: "c.csv", encoding: "UTF-8", separator: ";", lines: "2", columns: "3" },
      fileColumns: ["ref", "nombre", "familia"],
      refColumn: "ref",
      counts: { inserted: "2", updated: "0", unchanged: "0", deleted: "0", ignored: "0" },
      newColumns: ["ref", "nombre", "familia"],
      missingColumns: [],
      roles: { name: "nombre", category: "familia", listed: ["nombre", "familia"] },
      deleteAbsent: false,
      removeMissingColumns: false,
      optionsAction: noop,
      errors: [],
      sample: { columns: ["ref"], rows: [["A-1"]] },
      applyAction: noop,
    });
    const roles = c.texts.preview.roles;
    expect(html).toContain(`<dt>${roles.name}</dt><dd>nombre</dd>`);
    expect(html).toContain(`<dt>${roles.price}</dt><dd>${roles.none}</dd>`);
    expect(html).toContain(`<dt>${roles.listed}</dt><dd>nombre, familia</dd>`);
    expect(html).toContain("«Columnas»");
  });
});
