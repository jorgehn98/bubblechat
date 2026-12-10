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
