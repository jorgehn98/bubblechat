// @vitest-environment happy-dom
// The list re-reads itself while a document is processed: what changes must be said, without moving the keyboard.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { DocumentChanges } from "@/ui/templates/knowledge/DocumentChanges";
import type { DocumentStatus } from "@/ui/templates/knowledge/DocumentStatus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("es").knowledge.changes;
const doc = (id: string, status: DocumentStatus, retry = status === "failed") => ({ id, name: `${id}.md`, status, retry });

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

/** The changes above the rows' own buttons, which go away with the row or with its retry. */
const render = (documents: Array<ReturnType<typeof doc>>) =>
  act(async () =>
    root.render(
      <>
        <DocumentChanges documents={documents} texts={texts} />
        {documents.map(({ id, retry }) => (
          <div key={id}>
            {retry && (
              <button type="button" id={`retry-${id}`}>
                Reintentar
              </button>
            )}
            <button type="button" id={`delete-${id}`}>
              Borrar
            </button>
          </div>
        ))}
      </>,
    ),
  );
const said = () => host.querySelector("[role=status]")!.textContent;
const focus = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!.focus();

describe("DocumentChanges", () => {
  it("says nothing on load or on a re-read that changes nothing", async () => {
    await render([doc("a", "processing")]);
    await render([doc("a", "processing")]);
    expect(said()).toBe("");
  });

  it("says that a queued file is now being processed, politely and without taking the focus", async () => {
    await render([doc("a", "queued")]);
    await render([doc("a", "processing")]);
    expect(said()).toBe("Procesando: a.md.");
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ["ready", "Listo: a.md."],
    ["failed", "No se ha podido procesar: a.md."],
  ] as const)("says that processing ended (%s) without taking the focus", async (status, message) => {
    await render([doc("a", "processing")]);
    await render([doc("a", status)]);
    expect(said()).toBe(message);
    expect(document.activeElement).toBe(document.body);
  });

  it("takes the focus left by a deleted row", async () => {
    await render([doc("a", "ready"), doc("b", "ready")]);
    focus("delete-b");
    await render([doc("a", "ready")]);
    expect(said()).toBe("Documento borrado: b.md.");
    expect(document.activeElement?.textContent).toBe("Documento borrado: b.md.");
  });

  it.each(["failed", "processing"] as const)("takes the focus left by the retry of a %s document", async (status) => {
    await render([doc("a", status, true)]);
    focus("retry-a");
    // A stuck document keeps its status when queued again: only its retry goes.
    await render([doc("a", "processing", false)]);
    expect(said()).toBe("Procesando: a.md.");
    expect(document.activeElement?.textContent).toBe("Procesando: a.md.");
  });
});
