// "Añadir al conocimiento" of an unanswered question opens the text form with the question already written
// (the answer is left to a person); without it the dialog opens on the file form, as before.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AddDocumentDialog } from "@/ui/templates/knowledge/AddDocumentDialog";
import type { AddDocumentProps } from "@/ui/templates/knowledge/AddDocumentDialog";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const texts = copy.es.texts.add;
const QUESTION = "¿Hacéis envíos a Canarias?";

const render = (extra: Pick<AddDocumentProps, "initialMode" | "values" | "error">) =>
  renderToStaticMarkup(<AddDocumentDialog fileAction={noop} textAction={noop} limits={{ text: 1000 }} texts={texts} {...extra} />);

/** The tab that is selected, by its label. */
const selectedTab = (html: string) => /<button[^>]*aria-selected="true"[^>]*>([^<]*)</.exec(html)?.[1];

describe("AddDocumentDialog from an unanswered question", () => {
  it("opens on the text form with the question as the name and the text's first line", () => {
    const html = render({ initialMode: "text", values: { name: QUESTION, text: `${QUESTION}\n\n` } });
    expect(selectedTab(html)).toBe(texts.modes.text);
    expect(html).toContain(`value="${QUESTION}"`);
    expect(html).toMatch(/<textarea[^>]*>¿Hacéis envíos a Canarias\?\n\n<\/textarea>/);
  });

  it("opens on the file form without it", () => {
    expect(selectedTab(render({}))).toBe(texts.modes.file);
  });

  it("lets a failed text form still say which form failed", () => {
    expect(selectedTab(render({ initialMode: "file", error: { mode: "text", code: "no_text" } }))).toBe(texts.modes.text);
  });
});
