// The cost column is the admin's: a list without `showCost` shows no cost, and no cost
// text reaches the markup, even when the rows carry one by mistake.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";
import type { ConversationsListTemplateProps } from "@/ui/templates/conversations/ConversationsListTemplate";

import { copy } from "./_copy";
import { appearanceOptions } from "./_sample";

const c = copy.es;
const COST = "9,87654 US$";

function props(showCost: boolean): ConversationsListTemplateProps {
  return {
    // The same rows for both: each carries a cost.
    rows: [
      {
        id: "c1",
        href: "/conversations/c1",
        time: "hoy 10:42",
        appearance: { name: "Web", coat: "" },
        bot: "Faro",
        question: "¿Horario?",
        messages: "2 mensajes",
        cost: COST,
      },
    ],
    showCost,
    filters: { appearance: { options: appearanceOptions, value: "" } },
    texts: c.texts,
  };
}

describe("ConversationsListTemplate cost", () => {
  it("shows the admin each conversation's cost and its estimate label", () => {
    const html = renderToStaticMarkup(<ConversationsListTemplate {...props(true)} />);
    expect(html).toContain(COST);
    expect(html).toContain(c.texts.list.costLabel);
  });

  it("shows no cost without showCost, even when the rows carry one", () => {
    const html = renderToStaticMarkup(<ConversationsListTemplate {...props(false)} />);
    expect(html).not.toContain(COST);
    expect(html).not.toContain(c.texts.list.costLabel);
  });
});
