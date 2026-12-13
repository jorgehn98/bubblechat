// The model, tokens and cost rows are the admin's: without `showCost` they are not
// rendered, even when `usage` is passed by mistake. The same goes for a tool call's internal
// name and JSON details: a client user's item has neither, so its row has nothing to open.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import type { TranscriptTemplateProps } from "@/ui/templates/transcript/TranscriptTemplate";

import { copy } from "./_copy";
import { conversation, itemsFor, modelCalls, toolSummaries } from "./_sample";
import { dictionary } from "@/platform/i18n";

const c = copy.es;
const usage = { model: "vendor/secret-model", tokens: "1.234 / 567", cost: "7,65432 US$" };

function props(overrides: Partial<TranscriptTemplateProps>): TranscriptTemplateProps {
  return {
    title: conversation.title,
    appearance: { ...conversation.appearance, domain: "" },
    language: c.language,
    started: c.started,
    bot: "Faro",
    items: itemsFor("es", true),
    counts: c.counts,
    texts: c.texts,
    ...overrides,
  };
}

describe("TranscriptTemplate contact save that kept nothing", () => {
  it("shows a neutral «Sin guardar» pill, never «Correcta»", () => {
    const item = { kind: "tool" as const, id: "t-refused", summary: "No se guardó el contacto", duration: "0,1 s", ok: true, notSaved: true };
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ items: [item] })} />);
    expect(html).toContain("Sin guardar");
    expect(html).not.toContain(c.texts.tool.ok);
  });
});

describe("TranscriptTemplate call the turn ended under", () => {
  it("shows a warning «Interrumpida» pill, never «Error»", () => {
    const item = { kind: "tool" as const, id: "t-cut", summary: "La respuesta se cortó", duration: "2 s", ok: false, interrupted: true };
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ items: [item] })} />);
    expect(html).toContain(c.texts.tool.interrupted);
    expect(html).not.toContain(`>${c.texts.tool.error}<`);
  });
});

describe("TranscriptTemplate model calls", () => {
  const calls = { rows: modelCalls.es, truncated: false, texts: dictionary("es").conversations.detail.calls };

  it("lists each call with its provider and cost for the admin, and says when the list was cut", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ showCost: true, usage, calls })} />);
    for (const value of ["Llamadas al modelo", "Anthropic", "Wafer", "0,0247 US$", "Pendiente", "Fallida"]) expect(html).toContain(value);
    const cut = renderToStaticMarkup(<TranscriptTemplate {...props({ showCost: true, usage, calls: { ...calls, truncated: true, texts: { ...calls.texts, truncated: "solo las primeras 200" } } })} />);
    expect(cut).toContain("solo las primeras 200");
  });

  it("shows none of it without showCost, even when the calls are passed, and nothing for a conversation without calls", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ usage, calls })} />);
    for (const value of ["Llamadas al modelo", "Anthropic", "0,0247"]) expect(html).not.toContain(value);
    expect(renderToStaticMarkup(<TranscriptTemplate {...props({ showCost: true, usage, calls: { ...calls, rows: [] } })} />)).not.toContain("Llamadas al modelo");
  });
});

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

describe("TranscriptTemplate tool calls", () => {
  const summaries = toolSummaries.es;

  it("shows the admin the summary, the internal name and the opening details", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ items: itemsFor("es", true) })} />);
    for (const value of [summaries.t1, summaries.t2, "search_catalogue", "registrar_contacto", "&quot;results&quot;: 0", c.texts.tool.details]) {
      expect(html).toContain(value);
    }
    expect(html).toContain("<details");
  });

  it("shows a client user the summary alone, with nothing to open and no JSON", () => {
    const html = renderToStaticMarkup(<TranscriptTemplate {...props({ items: itemsFor("es", false) })} />);
    expect(html).toContain(summaries.t1);
    expect(html).toContain(summaries.t2);
    for (const hidden of ["search_catalogue", "registrar_contacto", "&quot;results&quot;", "Tiempo máximo", "<details", "<pre", c.texts.tool.details]) {
      expect(html).not.toContain(hidden);
    }
    // The outcome stays visible.
    expect(html).toContain(c.texts.tool.ok);
    expect(html).toContain(c.texts.tool.error);
  });

  it("renders the summary as text", () => {
    const summary = "Buscó <img src=x onerror=alert(1)>";
    const html = renderToStaticMarkup(
      <TranscriptTemplate {...props({ items: [{ kind: "tool", id: "t", summary, duration: "1,0 s", ok: true }] })} />,
    );
    expect(html).toContain("Buscó &lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
  });
});
