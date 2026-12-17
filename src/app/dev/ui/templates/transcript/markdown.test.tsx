// Assistant messages go through the shared Markdown renderer, the transcript's only
// HTML injection; visitor messages stay plain text.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import type { TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";

import { copy } from "./_copy";
import { conversation } from "./_sample";

const c = copy.es;
const UNTRUSTED = "**bold** <script>alert(1)</script> [l](javascript:alert(1)) <img src=x onerror=alert(1)>";

function render(items: TranscriptItem[], notices?: { aiNotice: string; privacy: string }): string {
  return renderToStaticMarkup(
    <TranscriptTemplate
      title={conversation.title}
      appearance={{ ...conversation.appearance, domain: "" }}
      language={c.language}
      started={c.started}
      bot="Faro"
      items={items}
      notices={notices}
      counts={c.counts}
      texts={c.texts}
    />,
  );
}

describe("TranscriptTemplate messages", () => {
  it("renders the assistant's Markdown and escapes everything else", () => {
    const html = render([{ kind: "message", id: "1", from: "assistant", text: UNTRUSTED }]);
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/href="javascript:/i);
  });

  it("names the scrolling box of a table, reachable from the keyboard, and says that a link opens in a new tab", () => {
    const html = render([{ kind: "message", id: "1", from: "assistant", text: "| a |\n|---|\n| [ficha](https://example.com) |" }]);
    expect(html).toContain(`tabindex="0" role="region" aria-label="${c.texts.markdown.table}"`);
    expect(html).toContain(`ficha<span class="sr-only"> ${c.texts.markdown.newTab}</span></a>`);
  });

  it("shows the appearance's notices with their labels, as plain text", () => {
    const html = render([], { aiNotice: "<b>ai</b> **x**", privacy: "privacy text" });
    expect(html).toContain(c.texts.system.aiNotice);
    expect(html).toContain(c.texts.system.privacy);
    expect(html).toContain("&lt;b&gt;ai&lt;/b&gt; **x**");
    expect(html).toContain("privacy text");
  });

  it("shows no notice lines without notices", () => {
    expect(render([])).not.toContain(c.texts.system.privacy);
  });

  it("shows the rating label on rated assistant answers only", () => {
    const positive = render([{ kind: "message", id: "1", from: "assistant", text: "Sí.", feedback: "positive" }]);
    expect(positive).toContain(c.texts.thread.feedback.helpful);
    const negative = render([{ kind: "message", id: "2", from: "assistant", text: "No.", feedback: "negative" }]);
    expect(negative).toContain(c.texts.thread.feedback.notHelpful);
    expect(render([{ kind: "message", id: "3", from: "assistant", text: "Sin valorar." }])).not.toContain(c.texts.thread.feedback.helpful);
    expect(render([{ kind: "message", id: "4", from: "visitor", text: "Hola" }])).not.toContain(c.texts.thread.feedback.helpful);
  });

  it("keeps the visitor's text literal", () => {
    const html = render([{ kind: "message", id: "1", from: "visitor", text: "**x** <b>y</b>" }]);
    expect(html).toContain("**x** &lt;b&gt;y&lt;/b&gt;");
    expect(html).not.toContain("<strong>");
  });
});
