// The analysis block of a transcript: the model and the settings link are the admin's, the summary is text, and the
// cost line gives the instance currency and, under it, the USD credits, to the admin only.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { TranscriptAnalysisProps } from "@/ui/templates/transcript/AnalysisCard";
import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import type { TranscriptTemplateProps } from "@/ui/templates/transcript/TranscriptTemplate";

import { copy } from "./_copy";
import { analysis, conversation, itemsFor } from "./_sample";

const c = copy.es;
const usage = { model: "vendor/chat-model", tokens: "1.234 / 567", cost: "0,03 €", credits: "0,0321 USD en créditos" };

const done = (over: Record<string, unknown> = {}): TranscriptAnalysisProps => ({
  view: {
    state: "done",
    summary: analysis.summary.es,
    intent: "Información de producto",
    topics: ["Portabultos"],
    sentiment: "Neutro",
    resolution: "Sin resolver",
    unanswered: ["¿Tenéis portabultos para una rueda de 16 pulgadas?"],
    flag: "El bot falló",
    analyzedAt: "hoy 09:48",
    model: "vendor/analytics-model",
    ...over,
  },
  settingsHref: "/settings",
  texts: c.analysis,
});

function props(over: Partial<TranscriptTemplateProps>): TranscriptTemplateProps {
  return {
    title: conversation.title,
    appearance: { ...conversation.appearance, domain: "" },
    language: c.language,
    started: c.started,
    bot: "Faro",
    items: itemsFor("es", true),
    counts: c.counts,
    texts: c.texts,
    ...over,
  };
}

const render = (over: Partial<TranscriptTemplateProps>) => renderToStaticMarkup(<TranscriptTemplate {...props(over)} />);

describe("TranscriptTemplate analysis", () => {
  it("shows the analysis with the model to the admin", () => {
    const html = render({ analysis: done(), showCost: true, usage });
    for (const value of [analysis.summary.es, "Información de producto", "El bot falló", "hoy 09:48", "vendor/analytics-model", c.analysis.labels.model]) {
      expect(html).toContain(value);
    }
  });

  it("shows a client user the analysis without the model, even when the view carries it", () => {
    const html = render({ analysis: done() });
    expect(html).toContain(analysis.summary.es);
    expect(html).not.toContain("vendor/analytics-model");
    expect(html).not.toContain(c.analysis.labels.model);
  });

  it("renders the model's summary and questions as text", () => {
    const html = render({ analysis: done({ summary: "Mira <b>esto</b> [enlace](https://example.com)", unanswered: ["<img src=x onerror=alert(1)>"] }) });
    expect(html).toContain("Mira &lt;b&gt;esto&lt;/b&gt; [enlace](https://example.com)");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="https://example.com"');
  });

  it("says when the analysis will run while it is pending", () => {
    const html = render({ analysis: { view: { state: "pending", minutes: "30" }, texts: c.analysis } });
    expect(html).toContain("30 minutos sin mensajes");
  });

  it("words the failure and says it retries", () => {
    const html = render({ analysis: { view: { state: "failed", reason: c.failedReason }, texts: c.analysis } });
    expect(html).toContain(c.failedReason);
    expect(html).toContain(c.analysis.failedNote);
  });

  it("gives the admin the link to the analytics settings when it is off, and a client user the sentence", () => {
    const off: TranscriptAnalysisProps = { view: { state: "off" }, settingsHref: "/settings", texts: c.analysis };
    const admin = render({ analysis: off, showCost: true, usage });
    const client = render({ analysis: off });
    expect(admin).toContain('href="/settings"');
    expect(client).toContain(c.analysis.off);
    expect(client).not.toContain('href="/settings"');
    expect(client).not.toContain(c.analysis.offSettings);
  });
});

describe("TranscriptTemplate cost line", () => {
  it("gives the admin the instance currency with the USD credits under it", () => {
    const html = render({ showCost: true, usage });
    expect(html).toContain("0,03 €");
    expect(html).toContain("0,0321 USD en créditos");
  });

  it("gives a client user neither, even when usage is passed", () => {
    const html = render({ usage });
    expect(html).not.toContain("0,03 €");
    expect(html).not.toContain("USD en créditos");
  });
});
