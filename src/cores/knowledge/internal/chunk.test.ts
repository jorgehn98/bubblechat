import { describe, expect, it } from "vitest";

import { CHUNK_MAX, CHUNK_OVERLAP, CHUNK_TARGET, chunkDocument, embeddingInput } from "./chunk";

const words = (count: number, prefix = "w") => Array.from({ length: count }, (_unused, index) => `${prefix}${index}`).join(" ");
const md = { pageStarts: null, markdown: true } as const;
const pathsAndContent = (text: string) => chunkDocument(text, md).map((c) => [c.headingPath, c.content]);
const question = (index: number) => `## Question number ${index}, about an order?\n\nThe short answer to it is number ${index}.\n\n`;

describe("chunkDocument on hostile runs of spaces", () => {
  it.each([200_000, 2_000_000])("takes linear time for a heading line followed by %i spaces, and does not read it as a heading", (spaces) => {
    const started = performance.now();
    const chunks = chunkDocument(`# x${" ".repeat(spaces)}y\n\nbody text`, md);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(chunks.every((chunk) => chunk.headingPath.length === 0)).toBe(true);
  });

  it("reads an ordinary heading with trailing spaces and closing hashes, and refuses one over 1,000 characters", () => {
    expect(chunkDocument("# Title  ##  \n\nbody", md).map((c) => c.headingPath)).toEqual([["Title"]]);
    expect(chunkDocument(`# ${"t".repeat(998)}\n\nbody`, md)[0]?.headingPath[0]).toHaveLength(200);
    expect(chunkDocument(`# ${"t".repeat(1_000)}\n\nbody`, md).every((c) => c.headingPath.length === 0)).toBe(true);
  });
});

describe("chunkDocument", () => {
  it("splits at headings and keeps the heading path of each chunk", () => {
    const text = ["Intro line.", "", "# Guide", "", "About the guide.", "", "## Sizes", "", "Boots run small.", "", "## Care", "", "Wipe them.", "", "# FAQ", "", "Ask us."].join("\n");
    const chunks = chunkDocument(text, md);
    expect(chunks.map((c) => [c.headingPath, c.content])).toEqual([
      [[], "Intro line."],
      [["Guide"], "About the guide."],
      [["Guide", "Sizes"], "Boots run small."],
      [["Guide", "Care"], "Wipe them."],
      [["FAQ"], "Ask us."],
    ]);
    expect(chunks.map((c) => c.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it("does not read a # line inside a code fence as a heading, nor in a PDF", () => {
    const text = "# Real\n\n```sh\n# not a heading\n```\n\nafter";
    expect(chunkDocument(text, md).map((c) => c.headingPath)).toEqual([["Real"]]);
    expect(chunkDocument("# not a heading in a pdf\n\nbody", { pageStarts: [0], markdown: false }).map((c) => c.headingPath)).toEqual([[]]);
  });

  it("packs paragraphs up to about 1,200 characters and overlaps the next chunk by at most 150", () => {
    const paragraphs = Array.from({ length: 8 }, (_unused, index) => `P${index} ${words(60, `p${index}_`)}`);
    const text = paragraphs.join("\n\n");
    const chunks = chunkDocument(text, md);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX);
    for (const [index, chunk] of chunks.entries()) {
      if (index === 0) continue;
      const previous = (chunks[index - 1] as { content: string }).content;
      // The start of a chunk repeats the end of the one before: a shared run of words, no longer than the overlap.
      const firstWord = chunk.content.split(/\s/)[0] as string;
      const at = previous.lastIndexOf(firstWord);
      expect(at).toBeGreaterThanOrEqual(0);
      const shared = previous.length - at;
      expect(shared).toBeLessThanOrEqual(CHUNK_OVERLAP);
      expect(previous.endsWith(chunk.content.slice(0, shared))).toBe(true);
    }
    expect(text.replace(/\s+/g, " ")).toContain((chunks.at(-1) as { content: string }).content.replace(/\s+/g, " "));
  });

  it("splits a paragraph longer than the maximum at sentence ends and never exceeds the maximum", () => {
    const sentence = "This sentence says something about the product. ";
    const text = sentence.repeat(120).trim();
    const chunks = chunkDocument(text, md);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX);
      expect(chunk.content.endsWith("product.")).toBe(true);
    }
  });

  it("cuts a text without spaces or punctuation anywhere, without splitting a surrogate pair", () => {
    const text = "😀".repeat(3_000);
    const chunks = chunkDocument(text, md);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX);
      expect(chunk.content).toBe(Array.from(chunk.content).join(""));
      expect(chunk.content).not.toMatch(/[\uD800-\uDBFF]$/);
      expect(chunk.content).not.toMatch(/^[\uDC00-\uDFFF]/);
    }
  });

  it("gives each chunk the page where it starts", () => {
    const pages = ["Alpha " + words(150, "a"), "Beta " + words(150, "b"), "Gamma " + words(150, "c")];
    let text = "";
    const pageStarts: number[] = [];
    for (const page of pages) {
      if (text) text += "\n\n";
      pageStarts.push(text.length);
      text += page;
    }
    const chunks = chunkDocument(text, { pageStarts, markdown: false });
    expect(chunks.map((c) => c.page)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(chunks[0]?.page).toBe(1);
    // Chunks never go back a page.
    const seen = chunks.map((c) => c.page as number);
    expect(seen).toEqual([...seen].toSorted((a, b) => a - b));
  });

  it("puts a chunk that starts on a page after empty pages on the right page", () => {
    // Pages 1 and 2 are empty: both start at 0, the text is page 3's.
    expect(chunkDocument("Only text", { pageStarts: [0, 0, 0], markdown: false })[0]?.page).toBe(3);
  });

  it("is deterministic and has no page without pages", () => {
    const text = `# T\n\n${words(500)}`;
    expect(chunkDocument(text, md)).toEqual(chunkDocument(text, md));
    expect(chunkDocument(text, md).every((c) => c.page === null)).toBe(true);
  });

  it("keeps the text of a heading that has nothing under it", () => {
    expect(pathsAndContent("# Hours: Monday to Saturday, 9 to 20\n# Phone: 555 0100")).toEqual([
      [["Hours: Monday to Saturday, 9 to 20"], "# Hours: Monday to Saturday, 9 to 20"],
      [["Phone: 555 0100"], "# Phone: 555 0100"],
    ]);
    expect(pathsAndContent("## Islands: 5 days\n## Mainland: 24 h\n\nIt costs 4 euros")).toEqual([
      [["Islands: 5 days"], "## Islands: 5 days"],
      [["Mainland: 24 h"], "It costs 4 euros"],
    ]);
    // An empty heading carries no title of its own, so the one above it still needs a chunk.
    expect(pathsAndContent("# A\n## \n# B\n\nbody")).toEqual([
      [["A"], "# A"],
      [["B"], "body"],
    ]);
    expect(pathsAndContent("# A\n# \n## C\n\nbody")).toEqual([
      [["A"], "# A"],
      [["C"], "body"],
    ]);
  });

  it("keeps the whole text of a heading that is cut in the heading path", () => {
    const title = `${words(60)} the last words`;
    const [withBody] = chunkDocument(`# ${title}\n\nbody`, md);
    expect(withBody?.headingPath[0]?.length).toBeLessThanOrEqual(200);
    expect(withBody?.content).toBe(`# ${title}\n\nbody`);
    expect(chunkDocument(`# ${title}\n\n## Sub\n\nbody`, md).map((c) => c.content)).toEqual([`# ${title}`, "body"]);
  });

  it("keeps one chunk per question in a long FAQ of short answers", () => {
    const chunks = chunkDocument(`# FAQ\n\n${Array.from({ length: 10_500 }, (_unused, index) => question(index)).join("")}`, md);
    expect(chunks).toHaveLength(10_500);
    expect(chunks[7]).toMatchObject({ headingPath: ["FAQ", "Question number 7, about an order?"], content: "The short answer to it is number 7." });
  });

  it("groups the small sections of a document with a huge number of them, with their headings in the content", () => {
    const tiny = chunkDocument("# a\nb\n".repeat(166_000), md);
    expect(tiny.length).toBeLessThan(2_000);
    expect(tiny.every((chunk) => chunk.content.length <= CHUNK_MAX)).toBe(true);
    expect(tiny.reduce((total, chunk) => total + chunk.content.split("# a\nb").length - 1, 0)).toBe(166_000);

    const long = words(150, "long");
    const listed = chunkDocument(`# Codes\n${Array.from({ length: 20_000 }, (_unused, index) => `## c${index}\nyes\n`).join("")}# Terms\n\n${long}\n\n${long}`, md);
    expect(listed.length).toBeLessThan(2_000);
    expect(listed[1]?.headingPath).toEqual(["Codes"]);
    expect(listed[1]?.content).toMatch(/^## c\d+\nyes\n## c\d+\nyes\n/);
    // A section that is not small is chunked as in any other document.
    expect(listed.at(-1)).toMatchObject({ headingPath: ["Terms"] });
    expect(listed.map((chunk) => chunk.position)).toEqual(listed.map((_chunk, index) => index));
  });
  it("returns nothing for blank text", () => {
    expect(chunkDocument("  \n\n ", md)).toEqual([]);
  });

  it("keeps chunks near the target size", () => {
    const chunks = chunkDocument(Array.from({ length: 40 }, () => words(30)).join("\n\n"), md);
    for (const chunk of chunks.slice(0, -1)) expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_TARGET + CHUNK_OVERLAP + 200);
  });
});

describe("embeddingInput", () => {
  it("puts the document name and the heading path in front of the content", () => {
    expect(embeddingInput("guide.pdf", { headingPath: ["Guide", "Sizes"], content: "Boots run small." })).toBe("guide.pdf\nGuide > Sizes\n\nBoots run small.");
    expect(embeddingInput("a.txt", { headingPath: [], content: "x" })).toBe("a.txt\n\n\nx");
  });
});
