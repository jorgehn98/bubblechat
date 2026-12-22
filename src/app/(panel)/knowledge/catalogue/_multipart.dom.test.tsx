// @vitest-environment happy-dom
// What the server reads from the catalogue's forms once they have crossed a multipart body, which rewrites quotes and
// line breaks in the field names: a FormData passed in memory would not show it.
import { createRequire } from "node:module";
import type { Writable } from "node:stream";

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { CatalogueImportTemplate } from "@/ui/templates/catalogue/CatalogueImportTemplate";
import { ColumnsDialog } from "@/ui/templates/catalogue/ColumnsDialog";
import { RowEditor } from "@/ui/templates/catalogue/RowEditor";

import { columnsInput, importOptions, rowValues } from "./_form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The parser Next reads the body of a server action with.
const busboy = createRequire(import.meta.url)("next/dist/compiled/busboy") as (config: { defParamCharset: string; headers: Record<string, string> }) => Writable;

const m = dictionary("es").catalogue;
const QUOTE = 'Pantalla (")';
const BREAK = "Precio\n(IVA)";
const LITERAL = "Descuento %22";
const KEYS = ["ref", QUOTE, BREAK, LITERAL];
// As an import leaves them: the label is the header.
const columns = KEYS.map((key) => ({ key, label: key, agentVisible: true, searchable: true, inList: true }));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));

// https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data
const lines = (text: string) => text.replace(/\r\n|\r|\n/g, "\r\n");
const name = (text: string) => lines(text).replaceAll("\r", "%0D").replaceAll("\n", "%0A").replaceAll('"', "%22");

/** The fields of a form after a browser writes them as multipart/form-data and Next parses them. */
async function posted(form: HTMLFormElement): Promise<FormData> {
  const parts = [...new FormData(form)].map(([key, value]) => `--b\r\nContent-Disposition: form-data; name="${name(key)}"\r\n\r\n${lines(String(value))}\r\n`);
  const received = new FormData();
  await new Promise<void>((resolve, reject) => {
    const parser = busboy({ defParamCharset: "utf8", headers: { "content-type": "multipart/form-data; boundary=b" } });
    parser.on("field", (key: string, value: string) => received.append(key, value));
    parser.on("close", resolve);
    parser.on("error", reject);
    parser.end(`${parts.join("")}--b--\r\n`);
  });
  return received;
}

const deleteAbsent = () => act(async () => host.querySelector<HTMLInputElement>("input[name=deleteAbsent]")!.click());
const formWith = (selector: string) => host.querySelector(selector)!.closest("form")!;

describe("catalogue forms over multipart", () => {
  it("saves a row under the very keys of its columns, with the cells nobody touched as they were", async () => {
    const values = { ref: "C\n1", [QUOTE]: "15", [BREAK]: "S: 10\nM: 5", [LITERAL]: "a\n".repeat(60) };
    await render(<RowEditor columns={columns} refKey="ref" rowId="row-1" values={values} action={() => undefined} cancelHref="/c" texts={m.texts.editor} />);
    expect(rowValues(await posted(formWith('[name="rowId"]')))).toEqual(values);
  });

  it("saves the columns, their roles and a removal under the very keys, with the labels nobody touched as they were", async () => {
    const withRole = columns.map((column) => (column.key === BREAK ? { ...column, role: "price" as const } : column));
    await render(<ColumnsDialog columns={withRole} refKey="ref" form={{ action: () => undefined }} texts={m.texts.columns} />);
    await act(async () => host.querySelectorAll<HTMLInputElement>('input[name="remove"]')[0]!.click());
    const input = columnsInput(await posted(formWith('[name="key"]')), "ref");
    expect(input.columns.map(({ key, label, agentVisible, searchable, inList, role }) => [key, label, agentVisible && searchable && inList, role])).toEqual([
      ["ref", "ref", true, null],
      [QUOTE, QUOTE, true, null],
      [BREAK, BREAK, true, "price"],
      [LITERAL, LITERAL, true, null],
    ]);
    expect(input.remove).toEqual([QUOTE]);
    expect(input.roles).toEqual({ name: "", price: BREAK, category: "" });
  });

  it("reviews and applies an import with the reference column that was chosen", async () => {
    await render(
      <CatalogueImportTemplate
        title="Importar CSV"
        catalogueHref="/c"
        fileHref="/i"
        texts={m.import.texts}
        state={{
          step: "preview",
          importId: "import-1",
          file: { name: "a.csv", encoding: "UTF-8", separator: ";", lines: "1", columns: "4" },
          fileColumns: KEYS,
          refColumn: BREAK,
          counts: { inserted: "1", updated: "0", unchanged: "0", deleted: "0", ignored: "0" },
          newColumns: [],
          missingColumns: [],
          deleteAbsent: false,
          removeMissingColumns: false,
          optionsAction: () => undefined,
          errors: [],
          sample: { columns: ["ref"], rows: [["A-1"]] },
          applyAction: () => undefined,
        }}
      />,
    );
    const apply = () => [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(m.import.texts.preview.apply))!;
    expect(importOptions(await posted(formWith('select[name="refColumn"]'))).refColumn).toBe(BREAK);
    expect(importOptions(await posted(apply().closest("form")!)).refColumn).toBe(BREAK);
    // The options are the preview's again after a change and its undo, so Aplicar is back.
    await deleteAbsent();
    expect(apply().getAttribute("aria-disabled")).toBe("true");
    await deleteAbsent();
    expect(apply().getAttribute("aria-disabled")).toBeNull();
  });
});
