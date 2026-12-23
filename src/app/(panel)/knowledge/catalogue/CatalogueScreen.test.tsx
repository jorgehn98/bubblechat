// The screen wires the page's data and bound actions into the template; the form results themselves
// (what a refused save hands back) are covered by the actions' integration tests.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { CatalogueScreen } from "./CatalogueScreen";

const c = dictionary("es").catalogue;
const noop = async () => ({});

const columns = [
  { key: "referencia", label: "Referencia", agentVisible: true, searchable: true },
  { key: "nombre", label: "Nombre", agentVisible: true, searchable: true },
];

function render(over: Partial<Parameters<typeof CatalogueScreen>[0]> = {}): string {
  return renderToStaticMarkup(
    <CatalogueScreen
      header={{ title: "Faro", subtitle: "2 filas · 2 columnas" }}
      columns={columns}
      refKey="referencia"
      rows={[{ id: "r1", cells: { referencia: "A-1", nombre: "Uno" }, href: "/knowledge/catalogue?bot=b&row=r1" }]}
      search={{ action: "/knowledge/catalogue", name: "q", hidden: { bot: "b" }, clearHref: "/knowledge/catalogue?bot=b" }}
      links={{ import: "/knowledge/catalogue/import?bot=b", addRow: "/knowledge/catalogue?bot=b&row=new" }}
      exportCsv={{ action: "/knowledge/catalogue/export", hidden: { bot: "b" } }}
      openColumns={false}
      saveColumns={noop}
      saveRow={noop}
      canEditAgent={false}
      texts={c.texts}
      {...over}
    />,
  );
}

describe("CatalogueScreen", () => {
  it("shows the table with its export form keeping the bot, and no agent switch for a client user", () => {
    const html = render();
    expect(html).toContain("A-1");
    expect(html).toMatch(/<form[^>]*action="\/knowledge\/catalogue\/export"[^>]*method="get"/);
    expect(html).toContain('<input type="hidden" name="bot" value="b"/>');
    expect(html).not.toContain('name="agentEnabled"');
  });

  it("opens the editor with one field per column, named as the action reads them", () => {
    const html = render({ editor: { rowId: "r1", contentHash: "h1", values: { referencia: "A-1", nombre: "Uno" }, cancelHref: "/knowledge/catalogue?bot=b" } });
    // What the row held when it was opened: without it a save is not checked against a later change.
    expect(html).toContain('<input type="hidden" name="contentHash" value="h1"/>');
    expect(html).toContain('name="col.referencia"');
    expect(html).toContain('name="col.nombre"');
    expect(html).toContain('value="Uno"');
  });

  it("says that the rows of a search that matched nothing are only the closest ones, with the query", () => {
    const search = { action: "/knowledge/catalogue", name: "q", value: "TRIA-7", hidden: { bot: "b" }, clearHref: "/knowledge/catalogue?bot=b" };
    const html = render({ search, similarToSearch: true });
    expect(html).toContain("Sin coincidencias exactas. Filas parecidas a «TRIA-7»:");
    expect(html).toContain("A-1");
    // Without the flag, rows under a search are matches and carry no such note.
    expect(render({ search })).not.toContain("Sin coincidencias exactas");
  });

  it("shows the notice of the page it came back to", () => {
    expect(render({ notice: { tone: "success", text: c.saved.row_saved } })).toContain("Fila guardada.");
  });
});
