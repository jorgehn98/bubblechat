import { describe, expect, it } from "vitest";

import { decodeEntities, walkHtml } from "./html";

describe("walkHtml", () => {
  it("turns h1 to h6 into Markdown headings and paragraphs into paragraphs", () => {
    const { markdown } = walkHtml("<h1>Title</h1><p>First <strong>bold</strong> and <em>soft</em>.</p><h3>Deep <a href=\"#x\">link</a></h3><p>Second</p>");
    expect(markdown).toBe("# Title\n\nFirst bold and soft.\n\n### Deep link\n\nSecond");
  });

  it("writes list items as dash lines and indents nested ones", () => {
    const { markdown } = walkHtml("<p>Before</p><ul><li>One</li><li>Two<ul><li>Inner</li></ul></li></ol></ul><ol><li><p>Para in item</p></li></ol><p>After</p>");
    expect(markdown).toBe("Before\n\n- One\n- Two\n  - Inner\n\n- Para in item\n\nAfter");
  });

  it("keeps table cells as text, rows as lines with cells joined by a bar, and counts the tables", () => {
    const html = "<table><tr><th>Size</th><th>Length</th></tr><tr><td><p>M</p></td><td>27&nbsp;cm</td></tr></table><p>Next</p>";
    expect(walkHtml(html)).toEqual({ markdown: "Size | Length\nM | 27 cm\n\nNext", tables: 1, images: 0 });
  });

  it("keeps the cells that follow a nested table in the same row", () => {
    const inner = "<table><tr><td>Cut</td><td>Colour</td></tr></table>";
    const html = `<table><tr><td><p>Service</p>${inner}<p>after</p></td><td><p>PRICE 49</p></td><td><p>HOURS 9-14</p></td></tr><tr><td>b</td><td>c</td></tr></table><p>Next</p>`;
    const { markdown, tables } = walkHtml(html);
    expect(markdown.split("\n").filter(Boolean)).toEqual(["Service", "Cut | Colour", "after", "PRICE 49 | HOURS 9-14", "b | c", "Next"]);
    expect(tables).toBe(1);
  });
  it("counts images and keeps no trace of them in the text", () => {
    expect(walkHtml('<p>See <img src="" alt="a > b"> here</p><p><img src=""></p>')).toEqual({ markdown: "See here", tables: 0, images: 2 });
  });

  it("keeps line breaks inside a paragraph", () => {
    expect(walkHtml("<p>Street 1<br />Town<br/>Country</p>").markdown).toBe("Street 1\nTown\nCountry");
  });

  it("decodes entities in text", () => {
    expect(walkHtml("<p>Fish &amp; chips &lt;3 &#233; &#x1F600; &quot;q&quot; &unknown;</p>").markdown).toBe('Fish & chips <3 é 😀 "q" &unknown;');
  });

  it("treats what is not HTML text as text and reads text outside any block", () => {
    expect(walkHtml("bare text<p>para</p>tail").markdown).toBe("bare text\n\npara\n\ntail");
    expect(walkHtml("").markdown).toBe("");
  });
});

describe("decodeEntities", () => {
  it("rejects code points that are not characters", () => {
    expect(decodeEntities("&#0;&#55357;&#1114112;&#x110000;")).toBe("\uFFFD\uFFFD\uFFFD\uFFFD");
  });
});
