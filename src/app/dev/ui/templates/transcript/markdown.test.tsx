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

function render(items: TranscriptItem[]): string {
  return renderToStaticMarkup(
    <TranscriptTemplate
      title={conversation.title}
      appearance={{ ...conversation.appearance, domain: "" }}
      language={c.language}
      started={c.started}
      bot="Faro"
      items={items}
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

  it("keeps the visitor's text literal", () => {
    const html = render([{ kind: "message", id: "1", from: "visitor", text: "**x** <b>y</b>" }]);
    expect(html).toContain("**x** &lt;b&gt;y&lt;/b&gt;");
    expect(html).not.toContain("<strong>");
  });
});
