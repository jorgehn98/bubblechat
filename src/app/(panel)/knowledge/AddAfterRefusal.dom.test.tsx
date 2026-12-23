// @vitest-environment happy-dom
// The page loaded with a file's refusal in its URL, which stays there: a text saved after it must not bring it back.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import type { AddTextState } from "./actions";
import { KnowledgeScreen } from "./KnowledgeScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { texts } = dictionary("es").knowledge;
const nothing = async () => {};
const guide = { id: "d1", name: "Guía.pdf", href: "/d1", type: "pdf", size: "1", chunks: "1", status: "ready", updated: "hoy", retryAction: nothing, deleteAction: nothing } as const;

let root: Root;
let host: HTMLElement;
let answer: AddTextState;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const textAction = async () => answer;
const show = (documents: Array<typeof guide>) =>
  act(async () =>
    root.render(
      <KnowledgeScreen
        title="Faro"
        sections={{ documents: "/knowledge", catalogue: "/knowledge/catalogue" }}
        documents={documents}
        add={{ uploadUrl: "/upload", limits: { text: 200_000 }, error: { mode: "file", code: "too_large" }, openKey: "file-error" }}
        textAction={textAction}
        canEditAgent={false}
        texts={texts}
      />,
    ),
  );
const dialog = () => host.querySelector("textarea")!.closest("dialog")!;
const send = (next: AddTextState) =>
  act(async () => {
    answer = next;
    host.querySelector("textarea")!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

it("opens on the file's refusal, and again on the text's, and stays closed once the text is saved", async () => {
  await show([guide]);
  expect(dialog().open).toBe(true);
  expect(dialog().textContent).toContain(texts.add.errors.too_large);

  await send({ error: { mode: "text", fields: { name: "Falta el nombre" } }, values: { name: "", text: "Hola" }, openKey: 1 });
  expect(dialog().open).toBe(true);
  expect(dialog().textContent).toContain("Falta el nombre");

  await send({});
  expect(dialog().open).toBe(false);
  expect(dialog().textContent).not.toContain(texts.add.errors.too_large);
});

it("stays closed when the saved text is the first document, which mounts the dialog again", async () => {
  await show([]);
  expect(dialog().open).toBe(true);
  await send({});
  await show([guide]);
  expect(dialog().open).toBe(false);
});
