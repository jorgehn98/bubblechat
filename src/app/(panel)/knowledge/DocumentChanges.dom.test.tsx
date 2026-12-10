// @vitest-environment happy-dom
// The list re-reads itself while a document is processed: what changes must be said.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { DocumentChanges } from "@/ui/templates/knowledge/DocumentChanges";
import type { DocumentStatus } from "@/ui/templates/knowledge/DocumentStatus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("es").knowledge.changes;
const doc = (id: string, status: DocumentStatus) => ({ id, name: `${id}.md`, status });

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

const render = (documents: Array<ReturnType<typeof doc>>) => act(async () => root.render(<DocumentChanges documents={documents} texts={texts} />));
const said = () => host.querySelector("[role=status]")!.textContent;

describe("DocumentChanges", () => {
  it("says nothing on load or on a re-read that changes nothing", async () => {
    await render([doc("a", "processing")]);
    await render([doc("a", "processing")]);
    expect(said()).toBe("");
  });

  it("says when processing ends, and a delete, taking the focus left by the removed row", async () => {
    await render([doc("a", "processing"), doc("b", "ready")]);
    await render([doc("a", "ready"), doc("b", "ready")]);
    expect(said()).toBe("Listo: a.md.");
    (document.activeElement as HTMLElement | null)?.blur();
    await render([doc("a", "ready")]);
    expect(said()).toBe("Documento borrado: b.md.");
    expect(document.activeElement?.textContent).toBe("Documento borrado: b.md.");
  });
});
