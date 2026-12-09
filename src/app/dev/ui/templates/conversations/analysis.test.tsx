// A row's pill is the analysis's resolution, one per row: "no está claro" is neutral wording of its own, a
// conversation not analysed yet has none, and a flag is text beside it, never a second pill.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConversationList } from "@/ui/templates/conversations/ConversationList";
import type { ConversationRow } from "@/ui/templates/conversations/ConversationList";

import { listTextsEs } from "./_copy";

const row = (over: Partial<ConversationRow>): ConversationRow => ({
  id: "c",
  time: "hoy 10:42",
  appearance: { name: "Web", coat: "" },
  bot: "Faro",
  question: "¿Horario?",
  messages: "2 mensajes",
  ...over,
});

const render = (rows: ConversationRow[], texts = listTextsEs) => renderToStaticMarkup(<ConversationList rows={rows} texts={texts} />);

describe("ConversationList analysis", () => {
  it("words each resolution, with its own pill tone", () => {
    const html = render([row({ id: "a", status: "resolved" }), row({ id: "b", status: "unresolved" }), row({ id: "c", status: "unclear" })]);
    for (const word of ["Resuelta", "Sin resolver", "No está claro"]) expect(html).toContain(word);
  });

  it("gives a conversation without an analysis no pill", () => {
    const html = render([row({})]);
    for (const word of ["Resuelta", "Sin resolver", "No está claro"]) expect(html).not.toContain(word);
  });

  it("leaves an unclear row without a pill when the page words only two resolutions", () => {
    const { unclear: _unclear, ...twoOnly } = listTextsEs;
    expect(render([row({ status: "unclear" })], twoOnly)).not.toContain("No está claro");
  });

  it("shows the intent and, for a flagged row, the reason beside one pill", () => {
    const html = render([row({ status: "unresolved", intent: "Precio", flag: "Pidió hablar con una persona" })]);
    expect(html).toContain("Precio");
    expect(html).toContain(`<b>${listTextsEs.flagged}</b> Pidió hablar con una persona`);
    expect(html.match(/Sin resolver/g)).toHaveLength(1);
  });

  it("shows the flag as text, so a model's markup does not become markup", () => {
    const html = render([row({ flag: "<img src=x onerror=alert(1)>" })]);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
  });
});
