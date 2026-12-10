// @vitest-environment happy-dom
// Changing an option no longer sends the form, so Aplicar must not apply options other than those on screen.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { CatalogueImportTemplate } from "@/ui/templates/catalogue/CatalogueImportTemplate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("es").catalogue.import.texts;
const counts = { inserted: "1", updated: "0", unchanged: "0", deleted: "3", ignored: "0" };

let root: Root;
let host: HTMLElement;
let sent: number;
let applied: number;
beforeEach(async () => {
  sent = 0;
  applied = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <CatalogueImportTemplate
        title="Importar CSV"
        catalogueHref="/c"
        fileHref="/i"
        texts={texts}
        state={{
          step: "preview",
          importId: "import-1",
          file: { name: "a.csv", encoding: "UTF-8", separator: ";", lines: "1", columns: "1" },
          fileColumns: ["ref"],
          refColumn: "ref",
          counts,
          newColumns: [],
          missingColumns: [],
          deleteAbsent: true,
          removeMissingColumns: false,
          optionsAction: () => {
            sent += 1;
          },
          errors: [],
          sample: { columns: ["ref"], rows: [["A-1"]] },
          applyAction: () => {
            applied += 1;
          },
        }}
      />,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const apply = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(texts.preview.apply))!;
const toggle = () => act(async () => host.querySelector<HTMLInputElement>("input[name=deleteAbsent]")!.click());

describe("import options", () => {
  it("sends nothing on a change and holds Aplicar until the options match the preview again", async () => {
    expect(apply().type).toBe("submit");
    await toggle();
    expect(sent).toBe(0);
    expect(apply().getAttribute("aria-disabled")).toBe("true");
    expect(apply().type).toBe("button");
    await toggle();
    expect(apply().getAttribute("aria-disabled")).toBeNull();
  });

  it("does not apply on an implicit submit (Enter on a checkbox) while the options differ from the preview", async () => {
    // happy-dom has no implicit submission: submit the form as the browser would.
    const form = apply().closest("form")!;
    const submit = () =>
      act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    await toggle();
    await submit();
    expect(applied).toBe(0);
    await toggle();
    await submit();
    expect(applied).toBe(1);
  });
});

describe("the lines of the preview", () => {
  it("shows the lists as links with their counts, the current page of one as a table, and the pages' links", async () => {
    await act(async () => {
      root.render(
        <CatalogueImportTemplate
          title="Importar CSV"
          catalogueHref="/c"
          fileHref="/i"
          texts={texts}
          state={{
            step: "preview",
            importId: "import-1",
            file: { name: "a.csv", encoding: "UTF-8", separator: ";", lines: "45", columns: "2" },
            fileColumns: ["ref", "name"],
            refColumn: "ref",
            counts,
            newColumns: [],
            missingColumns: [],
            deleteAbsent: false,
            removeMissingColumns: false,
            optionsAction: () => {},
            errors: [],
            lines: {
              kind: "inserted",
              tabs: [
                { kind: "inserted", label: "Insertadas (45)", href: "/i?list=inserted", current: true },
                { kind: "errors", label: "Con errores (2)", href: "/i?list=errors", current: false },
              ],
              columns: ["ref", "name"],
              rows: [{ key: "1", line: "2", ref: "A-1", cells: ["A-1", "Mug"] }],
              pagination: { status: "1–1 de 45", first: undefined, next: "/i?list=inserted&after=2&offset=1" },
            },
            sample: { columns: ["ref"], rows: [["A-1"]] },
            applyAction: () => {},
          }}
        />,
      );
    });
    const nav = host.querySelector(`nav[aria-label="${texts.preview.review.tabsLabel}"]`);
    expect([...(nav?.querySelectorAll("a") ?? [])].map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["Insertadas (45)", "/i?list=inserted", "page"],
      ["Con errores (2)", "/i?list=errors", null],
    ]);
    const table = host.querySelector(`table`);
    expect([...(table?.querySelectorAll("tbody td, tbody th") ?? [])].map((cell) => cell.textContent)).toEqual(expect.arrayContaining(["A-1", "Mug"]));
    const pages = host.querySelector(`nav[aria-label="${texts.preview.review.pages.label}"]`);
    expect(pages?.textContent).toContain("1–1 de 45");
    expect(pages?.querySelector(`a[href="/i?list=inserted&after=2&offset=1"]`)?.textContent).toContain(texts.preview.review.pages.next);
    // Nothing before the first page: the control is there but disabled.
    expect(pages?.querySelectorAll("a")).toHaveLength(1);
  });
});
