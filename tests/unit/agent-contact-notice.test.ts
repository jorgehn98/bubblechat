import { describe, expect, it } from "vitest";

import { formatNotice } from "@/cores/agent/internal/builtin/notice";
import { renderMarkdown } from "@/markdown/render";

// The notice is built for the widget's renderer, so the contract is what that renderer makes of it. It lives
// outside src/ because it imports an internal of `agent` and the renderer of `markdown`.

describe("the contact notice through the widget's renderer", () => {
  it("renders as one italic text and one safe link", () => {
    const html = renderMarkdown(formatNotice({ text: "We only use it to reply.", privacyUrl: "https://acme.example/privacy" }, "en"));
    expect(html).toBe(
      '<p><em>We only use it to reply.</em> <a href="https://acme.example/privacy" rel="noopener noreferrer" target="_blank">Privacy policy</a></p>',
    );
  });

  it("keeps the italics whole when the admin's text has asterisks, underscores, line breaks or markup", () => {
    for (const text of ["Use *bold* and **more**", "a_b _c_ d", "line one\n\n- not a list\nline two", "`code` [x](https://a.example) <b>", "*", "***"]) {
      const html = renderMarkdown(formatNotice({ text, privacyUrl: "https://acme.example/privacy" }, "en"));
      expect(html.startsWith("<p><em>")).toBe(true);
      // One paragraph, the italics close before the link, and no tag of the admin's text survives.
      expect(html).toMatch(/<\/em> <a href="https:\/\/acme.example\/privacy"/);
      expect(html.match(/<p>/g)).toHaveLength(1);
      expect(html).not.toContain("<b>");
    }
  });

  it("writes the link so the renderer accepts it when the URL has parentheses or quotes", () => {
    const html = renderMarkdown(formatNotice({ text: "Hi", privacyUrl: "https://acme.example/a(b)/it's" }, "en"));
    expect(html).toContain('<a href="https://acme.example/a%28b%29/it%27s"');
  });
});
