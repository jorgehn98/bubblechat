// @vitest-environment happy-dom
// Opening and closing the row editor are navigations: the focus must follow them.
import Link from "next/link";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { RowEditor } from "@/ui/templates/catalogue/RowEditor";
import { StatusSlot } from "@/ui/feedback/StatusSlot";

import { CatalogueFocus } from "./CatalogueFocus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("es").catalogue.texts.editor;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));

/** What the page renders: a screen keyed by everything that changes it. */
function Page({ editing, notice }: { editing?: string; notice?: string }) {
  const screen = `${editing}|${notice}`;
  return (
    <CatalogueFocus screen={screen} editing={editing} saved={notice !== undefined}>
      <div key={screen}>
        <StatusSlot>{notice}</StatusSlot>
        {editing !== undefined && (
          <RowEditor
            columns={[{ key: "ref", label: "Referencia", searchable: true, agentVisible: true }]}
            refKey="ref"
            rowId={editing === "new" ? undefined : editing}
            values={{}}
            action={() => undefined}
            cancelHref="/c"
            texts={texts}
          />
        )}
        <Link href="/c?row=row-1">A-1</Link>
        <Link href="/c?row=new">Añadir fila</Link>
      </div>
    </CatalogueFocus>
  );
}

const firstField = () => host.querySelector<HTMLInputElement>('input[name="col.ref"]');
const link = (text: string) => [...host.querySelectorAll("a")].find((a) => a.textContent === text);

describe("catalogue focus", () => {
  it("puts the focus in the first field of the editor when it opens", async () => {
    await render(<Page />);
    await render(<Page editing="row-1" />);
    expect(document.activeElement).toBe(firstField());
  });

  it("returns to the row, or to the add button, when the editor is cancelled", async () => {
    await render(<Page editing="row-1" />);
    await render(<Page />);
    expect(document.activeElement).toBe(link("A-1"));
    await render(<Page editing="new" />);
    await render(<Page />);
    expect(document.activeElement).toBe(link("Añadir fila"));
  });

  it("goes to the notice after a save", async () => {
    await render(<Page editing="row-1" />);
    await render(<Page notice="Fila guardada" />);
    expect(document.activeElement?.textContent).toBe("Fila guardada");
  });
});
