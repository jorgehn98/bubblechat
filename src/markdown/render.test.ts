import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";
import { renderMarkdown } from "./render";

const LINK = 'rel="noopener noreferrer" target="_blank"';
const ALLOWED_TAGS = new Set(["P", "BR", "STRONG", "EM", "CODE", "PRE", "A", "UL", "OL", "LI", "DIV", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "IMG"]);
const ALLOWED_ATTRIBUTES = new Set(["A[href]", "A[rel]", "A[target]", "OL[start]", "LI[value]", "DIV[class]", "TH[data-align]", "TD[data-align]", "IMG[class]", "IMG[loading]", "IMG[referrerpolicy]", "IMG[src]", "IMG[alt]"]);

const window = new Window();
afterAll(() => window.happyDOM.close());

// Parses the output as a browser would and fails on anything outside the allowlist.
function expectSafeDom(html: string): void {
  const root = window.document.createElement("div");
  root.innerHTML = html;
  const elements = [...root.querySelectorAll("*")];
  expect(elements.map((el) => el.tagName).filter((tag) => !ALLOWED_TAGS.has(tag))).toEqual([]);
  const attributes = elements.flatMap((el) => el.getAttributeNames().map((name) => `${el.tagName}[${name}]`));
  expect(attributes.filter((attribute) => !ALLOWED_ATTRIBUTES.has(attribute))).toEqual([]);
  // The only values the renderer writes besides links: fixed words, never input text.
  const fixed = [...root.querySelectorAll("div, th, td")].flatMap((el) => el.getAttributeNames().map((name) => el.getAttribute(name)));
  expect(fixed.filter((value) => !["md-table", "center", "right"].includes(value ?? ""))).toEqual([]);
  const numbers = [...root.querySelectorAll("ol[start], li[value]")].map((el) => el.getAttribute("start") ?? el.getAttribute("value") ?? "");
  expect(numbers.filter((number) => !/^\d{1,3}$/.test(number))).toEqual([]);
  const hrefs = [...root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
  expect(hrefs.filter((href) => !href.startsWith("https://"))).toEqual([]);
  const sources = [...root.querySelectorAll("img")].map((image) => image.getAttribute("src") ?? "");
  expect(sources.filter((src) => !src.startsWith("https://"))).toEqual([]);
}

describe("renderMarkdown formatting", () => {
  it.each([
    ["**bold** and __bold__", "<p><strong>bold</strong> and <strong>bold</strong></p>"],
    ["*em* and _em_", "<p><em>em</em> and <em>em</em></p>"],
    ["***both***", "<p><em><strong>both</strong></em></p>"],
    ["**bold *em* bold**", "<p><strong>bold <em>em</em> bold</strong></p>"],
    ["snake_case_name and __init__.py", "<p>snake_case_name and <strong>init</strong>.py</p>"],
    ["2 * 3 * 4 and a_b", "<p>2 * 3 * 4 and a_b</p>"],
    ["use `**x** <b>` here", "<p>use <code>**x** &lt;b&gt;</code> here</p>"],
    ["[docs](https://example.com/a?b=1&c=2)", `<p><a href="https://example.com/a?b=1&amp;c=2" ${LINK}>docs</a></p>`],
    ["[**bold** `code`](https://a.com)", `<p><a href="https://a.com" ${LINK}><strong>bold</strong> <code>code</code></a></p>`],
    ["**[x](https://a.com)**", `<p><strong><a href="https://a.com" ${LINK}>x</a></strong></p>`],
    ["one\ntwo\r\nthree\n\nfour", "<p>one<br>two<br>three</p><p>four</p>"],
    ["- a\n* b\n+ **c**", "<ul><li>a</li><li>b</li><li><strong>c</strong></li></ul>"],
    ["1. a\n2. b\n\n3. c", "<ol><li>a</li><li>b</li><li>c</li></ol>"],
    ["1. a\n   more\n- b", "<ol><li>a<br>more</li></ol><ul><li>b</li></ul>"],
    ["intro\n- a\n\n\nafter", "<p>intro</p><ul><li>a</li></ul><p>after</p>"],
    ["```ts\nconst a = **b** < c;\n\n[x](https://a.com)\n```\ntext", "<pre><code>const a = **b** &lt; c;\n\n[x](https://a.com)</code></pre><p>text</p>"],
    ["# title\n![img](https://a.com/i.png)\n> quote\nhttps://a.com", "<p># title<br><a href=\"https://a.com/i.png\" " + LINK + ">img</a><br>&gt; quote<br><a href=\"https://a.com\" " + LINK + ">a.com</a></p>"],
    ["", ""],
  ])("%j", (input, expected) => {
    expect(renderMarkdown(input)).toBe(expected);
  });
});

describe("renderMarkdown list numbers", () => {
  it.each([
    [
      "1. Open\n   - tap A\n2. Restart\n   - x\n3. End",
      '<ol><li>Open</li></ol><ul><li>tap A</li></ul><ol start="2"><li>Restart</li></ol><ul><li>x</li></ul><ol start="3"><li>End</li></ol>',
    ],
    ["1. Run\n```\nx\n```\n2. Next\n\nNote\n\n3. End", '<ol><li>Run</li></ol><pre><code>x</code></pre><ol start="2"><li>Next</li></ol><p>Note</p><ol start="3"><li>End</li></ol>'],
    ["Closed:\n24. Dezember\n31. Dezember\n1. Januar", '<p>Closed:</p><ol start="24"><li>Dezember</li><li value="31">Dezember</li><li value="1">Januar</li></ol>'],
    ["1. a\n   1. b\n   2. c\n2. d", '<ol><li>a</li><li value="1">b</li><li>c</li><li value="2">d</li></ol>'],
    // The usual shorthand: every item written as "1." counts on.
    ["1. a\n1. b\n\n1. c", "<ol><li>a</li><li>b</li><li>c</li></ol>"],
    ["0. a\n1. b", '<ol start="0"><li>a</li><li>b</li></ol>'],
    // A year or a code is not the number of an item.
    ["2026. A good year", "<p>2026. A good year</p>"],
  ])("shows the number written in %j", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });
});

describe("renderMarkdown code between three backticks on one line", () => {
  it.each([
    ["Your code:\n```ABC123```\nUse it before **Friday**.\n\n- one", "<p>Your code:<br><code>ABC123</code><br>Use it before <strong>Friday</strong>.</p><ul><li>one</li></ul>"],
    ["```ABC``` is your code", "<p><code>ABC</code> is your code</p>"],
    ["Use ```a`b <i>``` now", "<p>Use <code>a`b &lt;i&gt;</code> now</p>"],
    ["1. Copy\n   ```ABC```\n2. Paste", "<ol><li>Copy<br><code>ABC</code></li><li>Paste</li></ol>"],
    // Still arriving, or never closed: the text stays in sight.
    ["```ABC``", "<p>``<code>ABC</code>`</p>"],
    ["````md\nx", "<pre><code>x</code></pre>"],
  ])("%j", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });
});

const row = (n: number) => "|" + Array.from({ length: n }, (_, i) => ` c${i} |`).join("");
const delimiter = (n: number) => "|" + "---|".repeat(n);
const opens = (html: string, tag: string) => html.match(new RegExp(`<${tag}[ >]`, "g"))?.length ?? 0;
const body = (n: number) => Array.from({ length: n }, (_, i) => `| r${i} |`).join("\n");
const TABLE = (rows: string) => `<div class="md-table"><table>${rows}</table></div>`;

describe("renderMarkdown tables", () => {
  it.each([
    [
      "| Reference | Price |\n|---|---|\n| A1 | 10 € |\n| B2 | 20 € |",
      TABLE("<thead><tr><th>Reference</th><th>Price</th></tr></thead><tbody><tr><td>A1</td><td>10 €</td></tr><tr><td>B2</td><td>20 €</td></tr></tbody>"),
    ],
    ["a | b\n--|--\n1 | 2", TABLE("<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody>")],
    ["| a |\n|:-|\n| 1 |", TABLE("<thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody>")],
    [
      "| l | c | r | n |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |",
      TABLE(
        '<thead><tr><th>l</th><th data-align="center">c</th><th data-align="right">r</th><th>n</th></tr></thead>' +
          '<tbody><tr><td>1</td><td data-align="center">2</td><td data-align="right">3</td><td>4</td></tr></tbody>',
      ),
    ],
    ["| a | b |\n|---|---|", TABLE("<thead><tr><th>a</th><th>b</th></tr></thead>")],
    [
      "| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |\n| |",
      TABLE("<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr><tr><td></td><td></td></tr></tbody>"),
    ],
    [
      "| a | b |\n|---|---|\n| x \\| y | z |",
      TABLE("<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>x | y</td><td>z</td></tr></tbody>"),
    ],
    [
      "| **a** | b |\n|---|---|\n| `c` *d* [l](https://a.com) | [x](javascript:alert(1)) [y](http://a.com) |",
      TABLE(
        "<thead><tr><th><strong>a</strong></th><th>b</th></tr></thead><tbody><tr><td><code>c</code> <em>d</em> " +
          `<a href="https://a.com" ${LINK}>l</a></td><td>[x](javascript:alert(1)) [y](http://a.com)</td></tr></tbody>`,
      ),
    ],
    [
      "intro\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter\n- x",
      "<p>intro</p>" + TABLE("<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody>") + "<p>after</p><ul><li>x</li></ul>",
    ],
    [
      "| a |\n|---|\n| 1 |\ntext after",
      TABLE("<thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody>") + "<p>text after</p>",
    ],
    [
      "- item\n| a |\n|---|\n| 1 |\n- item",
      "<ul><li>item</li></ul>" + TABLE("<thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody>") + "<ul><li>item</li></ul>",
    ],
    ["| a | b |\r\n|---|---|\r\n| 1 | 2 |", TABLE("<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody>")],
  ])("%j", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });

  it.each([
    ["| a | b |\n|---|", "<p>| a | b |<br>|---|</p>"],
    ["| a | b |\n|---|---|---|", "<p>| a | b |<br>|---|---|---|</p>"],
    ["| a | b |\n| 1 | 2 |", "<p>| a | b |<br>| 1 | 2 |</p>"],
    ["| a | b |\n|--x|---|", "<p>| a | b |<br>|--x|---|</p>"],
    ["| a | b |\n|:|:|", "<p>| a | b |<br>|:|:|</p>"],
    ["no pipes\n---", "<p>no pipes<br>---</p>"],
    ["a b\n|---|---|", "<p>a b<br>|---|---|</p>"],
    ["| a | b |", "<p>| a | b |</p>"],
    ["```\n| a |\n|---|\n```", "<pre><code>| a |\n|---|</code></pre>"],
  ])("leaves %j as text", (input, expected) => {
    expect(renderMarkdown(input)).toBe(expected);
  });

  it("keeps a table under the item of a list inside that item, so the numbering goes on", () => {
    const rows = "<thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody>";
    const html = renderMarkdown("1. Option\n   | a | b |\n   |---|---|\n   | 1 | 2 |\n2. Next\n   more");
    expect(html).toBe(`<ol><li>Option${TABLE(rows)}</li><li>Next<br>more</li></ol>`);
    expectSafeDom(html);
    // A table that starts at the margin still ends the list; an indented line that is no header stays text.
    expect(renderMarkdown("- a\n| a |\n|---|")).toBe("<ul><li>a</li></ul>" + TABLE("<thead><tr><th>a</th></tr></thead>"));
    expect(renderMarkdown("- a\n  | x | y |\n  | 1 | 2 |")).toBe("<ul><li>a<br>| x | y |<br>| 1 | 2 |</li></ul>");
  });

  it("stops a table at 200 body rows and goes on with the rest as text", () => {
    const html = renderMarkdown(`| a |\n|---|\n${body(250)}`);
    expect(html.match(/<tr>/g)).toHaveLength(201); // header + 200
    expect(html).toContain("<td>r199</td></tr></tbody></table></div><p>| r200 |<br>");
    expect(html.endsWith("| r249 |</p>")).toBe(true);
    expect(renderMarkdown(`| a |\n|---|\n${body(200)}`).match(/<tr>/g)).toHaveLength(201);
  });

  it("leaves a table over 20 columns as text and accepts one of exactly 20", () => {
    expect(renderMarkdown(`${row(21)}\n${delimiter(21)}\n${row(21)}`)).not.toContain("<table>");
    expect(renderMarkdown(`${row(20)}\n${delimiter(20)}\n${row(20)}`).match(/<th>/g)).toHaveLength(20);
  });

  it("escapes hostile text in headers, cells and the delimiter row", () => {
    const html = renderMarkdown(
      '| <script>alert(1)</script> | <img src=x onerror="alert(1)"> |\n|---|"><svg onload=alert(1)>|\n| "><svg onload=alert(1)> | \'x\' |',
    );
    expect(html).toBe(
      '<p>| &lt;script&gt;alert(1)&lt;/script&gt; | &lt;img src=x onerror=&quot;alert(1)&quot;&gt; |<br>|---|&quot;&gt;&lt;svg onload=alert(1)&gt;|<br>| &quot;&gt;&lt;svg onload=alert(1)&gt; | &#39;x&#39; |</p>',
    );
    const ok = renderMarkdown(
      '| <script>alert(1)</script> | <img src=x onerror="alert(1)"> |\n|---|---|\n| "><svg onload=alert(1)> | \'x\' |',
    );
    expect(ok).toBe(
      TABLE(
        "<thead><tr><th>&lt;script&gt;alert(1)&lt;/script&gt;</th><th>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</th></tr></thead>" +
          "<tbody><tr><td>&quot;&gt;&lt;svg onload=alert(1)&gt;</td><td>&#39;x&#39;</td></tr></tbody>",
      ),
    );
    expectSafeDom(ok);
  });

  it("yields balanced, safe HTML for every prefix of a streamed table", () => {
    const input = "Prices:\n\n| Ref | **Price** |\n|:---|---:|\n| A1 | `10` € |\n| B2 | [x](https://a.com) |\n\nDone.";
    const nested = "1. Option\n   | Ref | **Price** |\n   |:---|---:|\n   | A1 | `10` € |\n2. Next";
    for (const text of [input, nested]) for (let end = 0; end <= text.length; end++) expectSafeDom(renderMarkdown(text.slice(0, end)));
    for (const text of [input, nested]) for (let end = 0; end <= text.length; end++) {
      const html = renderMarkdown(text.slice(0, end));
      for (const tag of ["table", "thead", "tbody", "tr", "th", "td", "div", "li", "ol"]) {
        expect(html.split(`</${tag}>`).length - 1).toBe(opens(html, tag));
      }
    }
  });
});

describe("renderMarkdown labels", () => {
  const labels = { table: 'Table "<x>"', newTab: "(new <tab>)" };

  it("makes a table's box focusable and named, and tells that a link opens a new tab, escaping both texts", () => {
    expect(renderMarkdown("[docs](https://a.com)\n\n| a |\n|---|", labels)).toBe(
      `<p><a href="https://a.com" ${LINK}>docs<span class="sr-only"> (new &lt;tab&gt;)</span></a></p>` +
        '<div class="md-table" tabindex="0" role="region" aria-label="Table &quot;&lt;x&gt;&quot;"><table><thead><tr><th>a</th></tr></thead></table></div>',
    );
  });
});

const bareLink = (href: string, shown: string) => `<a href="${href}" ${LINK}>${shown}</a>`;

describe("renderMarkdown bare URLs", () => {
  it.each([
    ["Sheet: https://www.example.com/a/sheet.php?d=1&id=2.", `Sheet: ${bareLink("https://www.example.com/a/sheet.php?d=1&amp;id=2", "www.example.com/a/sheet.php?d=1&amp;id=2")}.`],
    ["https://example.com/a/very/long/path/to/a/sheet.pdf", bareLink("https://example.com/a/very/long/path/to/a/sheet.pdf", "example.com/a/very/long/path/to/a/s…")],
    ["(https://a.com/x(1).jpg), b", `(${bareLink("https://a.com/x(1).jpg", "a.com/x(1).jpg")}), b`],
    ["**https://a.com/** and *https://a.com/b_c_d*", `<strong>${bareLink("https://a.com/", "a.com")}</strong> and <em>${bareLink("https://a.com/b_c_d", "a.com/b_c_d")}</em>`],
    ["«https://a.com/ñ» https://a.com/&", `«${bareLink("https://a.com/ñ", "a.com/ñ")}» ${bareLink("https://a.com/", "a.com")}&amp;`],
    ["„https://a.com/b“", `„${bareLink("https://a.com/b", "a.com/b")}“`],
    // The text of a link that is still arriving, or that was refused: never one link through the "](".
    ["[https://a.com/x](https://a.com/x", `[${bareLink("https://a.com/x", "a.com/x")}](https://a.com/x`],
    ["[https://a.com/x](http://a.com/x)", `[${bareLink("https://a.com/x", "a.com/x")}](http://a.com/x)`],
    ['"https://a.com/b"<b>', `&quot;${bareLink("https://a.com/b", "a.com/b")}&quot;&lt;b&gt;`],
  ])("makes a link of the one in %j, shortened", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(`<p>${expected}</p>`);
    expectSafeDom(html);
  });

  it("always shows the whole host, however long, so the link does not hide where it goes", () => {
    const host = `bank.example.${"a".repeat(50)}.evil.example`;
    expect(renderMarkdown(`https://${host}/login`)).toContain(`>${host}/login</a>`);
  });

  it.each(["http://a.com", "xhttps://a.com", "https://", "https://bank.example@evil.example/", "https://a.com/L'Or", "`https://a.com`", "[x](https://a.com", "[x](https://a.com/ b)", `https://a.com/${"a".repeat(2_048)}`])("leaves %j as text", (input) => {
    expect(renderMarkdown(input)).not.toContain("<a ");
  });

  it.each(["https://", "https://a@", "https://a.com/)", "https://a.com/ ", "(https://a.com/b) "])("renders 20 000 repetitions of %j quickly", (unit) => {
    const start = performance.now();
    const html = renderMarkdown(unit.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(1500);
    expectSafeDom(html);
  }, 20_000);
});

const IMAGES = { hosts: ["img.example.com"] };
const img = (src: string, alt: string) => `<img class="md-img" loading="lazy" referrerpolicy="no-referrer" src="${src}" alt="${alt}">`;

describe("renderMarkdown images", () => {
  it.each([
    ["![A lamp](https://img.example.com/a.php?id=1&s=2)", `<p>${img("https://img.example.com/a.php?id=1&amp;s=2", "A lamp")}</p>`],
    ["Here: ![](https://img.example.com/a.png) it is", `<p>Here: ${img("https://img.example.com/a.png", "")} it is</p>`],
    ["![x](https://IMG.example.com:443/a.png)", `<p>${img("https://IMG.example.com:443/a.png", "x")}</p>`],
    ['![" onerror="alert(1)](https://img.example.com/a.png)', `<p>${img("https://img.example.com/a.png", "&quot; onerror=&quot;alert(1)")}</p>`],
    ["- ![a](https://img.example.com/a.png)\n- b", `<ul><li>${img("https://img.example.com/a.png", "a")}</li><li>b</li></ul>`],
    ["| a |\n|---|\n| ![a](https://img.example.com/a.png) |", TABLE(`<thead><tr><th>a</th></tr></thead><tbody><tr><td>${img("https://img.example.com/a.png", "a")}</td></tr></tbody>`)],
  ])("loads %j from a listed host", (input, expected) => {
    const html = renderMarkdown(input, {}, IMAGES);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });

  it.each([
    "https://other.example/a.png",
    "https://sub.img.example.com/a.png",
    "https://img.example.com.evil.example/a.png",
    "https://img.example.com:8443/a.png",
  ])("makes %s a link, as every image without a list", (url) => {
    const link = `<p><a href="${url}" ${LINK}>a <strong>lamp</strong></a></p>`;
    expect(renderMarkdown(`![a **lamp**](${url})`, {}, IMAGES)).toBe(link);
    expect(renderMarkdown(`![a **lamp**](${url})`)).toBe(link);
  });

  it.each([
    "![x](http://img.example.com/a.png)",
    "![x](javascript:alert(1))",
    "![x](data:image/png;base64,AAAA)",
    "![x](//img.example.com/a.png)",
    "![x](https://u:p@img.example.com/a.png)",
    "![x](https://img.example.com/a.png",
    "`![x](https://img.example.com/a.png)`",
  ])("loads nothing for %j", (input) => {
    const html = renderMarkdown(input, {}, IMAGES);
    expect(html).not.toMatch(/<(img|a) /);
    expectSafeDom(html);
  });

  it("names a link to an image without a description by its host", () => {
    expect(renderMarkdown("![](https://other.example/a.png)", {}, IMAGES)).toBe(`<p><a href="https://other.example/a.png" ${LINK}>other.example</a></p>`);
    // A host can decode to a quote.
    expect(renderMarkdown("![](https://a%22b.example/a.png)")).toBe(`<p><a href="https://a%22b.example/a.png" ${LINK}>a&quot;b.example</a></p>`);
  });

  it("shows the description in a box of the image's size while the text arrives, requesting nothing", () => {
    expect(renderMarkdown("![A lamp](https://img.example.com/a.png)", {}, { ...IMAGES, pending: true })).toBe('<p><span class="md-img">A lamp</span></p>');
  });

  it.each(["![", "![](", "![x](", "![x](https://img.example.com/a.png)"])("renders 20 000 repetitions of %j quickly", (unit) => {
    const start = performance.now();
    const html = renderMarkdown(unit.repeat(20_000), {}, IMAGES);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(html).not.toBe("");
  });
});

describe("renderMarkdown on partial streaming input", () => {
  it.each([
    ["```js\nlet a = 1;\n**x", "<pre><code>let a = 1;\n**x</code></pre>"],
    ["some **bold", "<p>some **bold</p>"],
    ["some _em", "<p>some _em</p>"],
    ["`code", "<p>`code</p>"],
    ["[text](https://a", "<p>[text](https://a</p>"],
    ["[text](", "<p>[text](</p>"],
    ["1. one\n2.", "<ol><li>one</li></ol><p>2.</p>"],
  ])("%j", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });
});

describe("renderMarkdown injection", () => {
  it("has a DOM check that rejects unsafe markup", () => {
    expect(() => expectSafeDom("<img src=x onerror=alert(1)>")).toThrow(/deeply equal/);
    expect(() => expectSafeDom('<p onclick="x">a</p>')).toThrow(/deeply equal/);
    expect(() => expectSafeDom('<a href="javascript:x">a</a>')).toThrow(/deeply equal/);
  });

  it.each([
    ["<script>alert(1)</script>", "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>"],
    ['<img src=x onerror="alert(1)">', "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>"],
    ["[x](javascript:alert(1))", "<p>[x](javascript:alert(1))</p>"],
    ["[x](JavaScript:alert(1))", "<p>[x](JavaScript:alert(1))</p>"],
    ["[x]( javascript:alert(1))", "<p>[x]( javascript:alert(1))</p>"],
    ["[x](java\tscript:alert(1))", "<p>[x](java\tscript:alert(1))</p>"],
    ["[x](&#106;avascript:alert(1))", "<p>[x](&amp;#106;avascript:alert(1))</p>"],
    ["[x](https&#58;//a.com)", "<p>[x](https&amp;#58;//a.com)</p>"],
    ["[x](data:text/html,<script>alert(1)</script>)", "<p>[x](data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;)</p>"],
    ["[x](http://a.com)", "<p>[x](http://a.com)</p>"],
    ["[x](HTTPS://a.com)", "<p>[x](HTTPS://a.com)</p>"],
    ["[x](//evil.com)", "<p>[x](//evil.com)</p>"],
    ["[x](https://)", "<p>[x](https://)</p>"],
    ["[x](https://a.com/ b)", "<p>[x](https://a.com/ b)</p>"],
    ["[x](https://a.com\n)", "<p>[x](https://a.com<br>)</p>"],
    ["[x](https://a.com\\@evil.com)", "<p>[x](https://a.com\\@evil.com)</p>"],
    ["[x](https://bank.example@evil.co/)", "<p>[x](https://bank.example@evil.co/)</p>"],
    ["[x](https://u:p@evil.co)", "<p>[x](https://u:p@evil.co)</p>"],
    ['[x](https://a.com" onclick="alert(1))', "<p>[x](https://a.com&quot; onclick=&quot;alert(1))</p>"],
    ['[x](https://a.com"onclick="alert(1))', "<p>[x](https://a.com&quot;onclick=&quot;alert(1))</p>"],
    ["[x](https://a.com'onclick='alert(1))", "<p>[x](https://a.com&#39;onclick=&#39;alert(1))</p>"],
    ["[x](https://a.com/><script>)", "<p>[x](https://a.com/&gt;&lt;script&gt;)</p>"],
    [
      '[<b>"x"</b>](https://a.com)',
      `<p><a href="https://a.com" ${LINK}>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</a></p>`,
    ],
    ["`<img src=x onerror=alert(1)>`", "<p><code>&lt;img src=x onerror=alert(1)&gt;</code></p>"],
    ["`[x](javascript:alert(1))`", "<p><code>[x](javascript:alert(1))</code></p>"],
    ["```<script>\n<script>alert(1)</script>", "<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>"],
    [
      "[a [b](https://b.com)](https://c.com)",
      `<p>[a <a href="https://b.com" ${LINK}>b</a>](https://c.com)</p>`,
    ],
    ["[[x](https://a.com)](javascript:alert(1))", `<p>[<a href="https://a.com" ${LINK}>x</a>](javascript:alert(1))</p>`],
    ["](](](https://a.com)", "<p>](](](https://a.com)</p>"],
    ["[x](https://a.com)](https://b.com)", `<p><a href="https://a.com" ${LINK}>x</a>](https://b.com)</p>`],
    ["*<i>*_<u>_", "<p><em>&lt;i&gt;</em><em>&lt;u&gt;</em></p>"],
    ["&lt;script&gt; &amp; &#39;", "<p>&amp;lt;script&amp;gt; &amp;amp; &amp;#39;</p>"],
  ])("%j", (input, expected) => {
    const html = renderMarkdown(input);
    expect(html).toBe(expected);
    expectSafeDom(html);
  });

  it("keeps every link https-only in a mixed hostile message", () => {
    const html = renderMarkdown(
      "**[a](https://ok.com)** [b](javascript:x) `[c](https://x)`\n- [d](vbscript:x)\n```\n[e](https://x)",
    );
    expect(html.match(/<a /g)).toHaveLength(1);
    expectSafeDom(html);
  });
});

describe("renderMarkdown performance", () => {
  it.each([
    ["a very long header row of pipes", "|".repeat(100_000) + "\n|---|\n| 1 |"],
    ["a very long delimiter row", "| a |\n" + "|-".repeat(100_000) + "\n| 1 |"],
    ["many escaped pipes in a cell", "| a |\n|---|\n| " + "\\|".repeat(50_000) + " |"],
    ["many columns in a body row", "| a | b |\n|---|---|\n" + "| x ".repeat(100_000)],
    ["many rows", "| a | b |\n|---|---|\n" + "| x | **y** |\n".repeat(2_000)],
    ["many lines that look like headers", "| a | b |\n".repeat(30_000)],
    ["a delimiter made of spaces", "| a |\n|" + " ".repeat(50_000) + "-" + " ".repeat(50_000) + "x"],
  ])("renders %s quickly", (_, input) => {
    const start = performance.now();
    const html = renderMarkdown(input);
    expect(performance.now() - start).toBeLessThan(1500);
    expectSafeDom(html);
  });

  it.each(["*", "_", "[", "]", "`", "```", "```a", "](", "[](", "[x](", "*a ", "a_", "**a", "_a_b ", "[*`"])(
    "renders 20 000 repetitions of %j quickly",
    (unit) => {
      const input = unit.repeat(20_000);
      const start = performance.now();
      const html = renderMarkdown(input);
      // Linear input renders in a few ms; quadratic scans take seconds. Loose for CI.
      expect(performance.now() - start).toBeLessThan(1500);
      expectSafeDom(html);
    },
  );

  it("rejects many link attempts before one distant ')' quickly", () => {
    // Each "[a](" used to copy and unescape the whole rest of the line: seconds of CPU on
    // the panel's server for one stored answer.
    const input = "[a](".repeat(6_000) + "&".repeat(30_000) + ")";
    const start = performance.now();
    const html = renderMarkdown(input);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(html).not.toContain("<a ");
    expectSafeDom(html);
  });

  it("keeps links up to the length limit and leaves longer ones as text", () => {
    const path = "a".repeat(2_000);
    expect(renderMarkdown(`[x](https://example.com/${path})`)).toContain("<a ");
    expect(renderMarkdown(`[x](https://example.com/${path}${path})`)).not.toContain("<a ");
  });
});