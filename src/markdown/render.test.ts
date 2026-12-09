import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";
import { renderMarkdown } from "./render";

const LINK = 'rel="noopener noreferrer" target="_blank"';
const ALLOWED_TAGS = new Set(["P", "BR", "STRONG", "EM", "CODE", "PRE", "A", "UL", "OL", "LI"]);
const ALLOWED_ATTRIBUTES = new Set(["A[href]", "A[rel]", "A[target]"]);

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
  const hrefs = [...root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
  expect(hrefs.filter((href) => !href.startsWith("https://"))).toEqual([]);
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
    ["# title\n![img](https://a.com/i.png)\n> quote\nhttps://a.com", "<p># title<br>!<a href=\"https://a.com/i.png\" " + LINK + ">img</a><br>&gt; quote<br>https://a.com</p>"],
    ["", ""],
  ])("%j", (input, expected) => {
    expect(renderMarkdown(input)).toBe(expected);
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
  it.each(["*", "_", "[", "]", "`", "](", "[](", "[x](", "*a ", "a_", "**a", "_a_b ", "[*`"])(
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