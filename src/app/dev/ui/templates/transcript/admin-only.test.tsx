// The model, tokens and cost rows are the admin's: without `showCost` they are not
// rendered, even when `usage` is passed by mistake.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import type { TranscriptTemplateProps } from "@/ui/templates/transcript/TranscriptTemplate";

import { copy } from "./_copy";
import { conversation, items } from "./_sample";

const c = copy.es;
const usage = { model: "vendor/secret-model", tokens: "1.234 / 567", cost: "7,65432 US$" };

function props(overrides: Partial<TranscriptTemplateProps>): TranscriptTemplateProps {
  return {
    title: conversation.title,
    appearance: { ...conversation.appearance, domain: "" },
    language: c.language,
    started: c.started,
    bot: "Faro",
    items,
    counts: c.counts,
    texts: c.texts,
    ...overrides,
  };
}

describe("TranscriptTemplate usage", () => {
  it("shows the admin the model, tokens and cost", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ showCost: true, usage })} />);
    for (const value of [usage.model, usage.tokens, usage.cost, c.texts.meta.model, c.texts.meta.cost]) expect(html).toContain(value);
  });

  it("shows none of it without showCost, even when usage is passed", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ usage })} />);
    for (const value of [usage.model, usage.tokens, usage.cost, c.texts.meta.model, c.texts.meta.tokens, c.texts.meta.cost]) {
      expect(html).not.toContain(value);
    }
  });

  it("shows none of it with showCost but no usage", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ showCost: true })} />);
    expect(html).not.toContain(c.texts.meta.model);
    expect(html).not.toContain(c.texts.meta.cost);
  });
});
