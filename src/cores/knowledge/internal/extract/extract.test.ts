import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { AddDocumentError } from "../contract";
import { blankPdf, buildZip } from "../test-kit";
import { extractFile, fileTypeOf, prepareText } from "./extract";

// These tests start the real extraction child (source mode, Node's type stripping), as the app does.

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url))));

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    if (error instanceof AddDocumentError) return error.code;
    throw error;
  }
  return "no error";
}

describe("extractFile: PDF", () => {
  it("extracts the text of each page and records where each page starts", async () => {
    const doc = await extractFile("manual.PDF", fixture("normal.pdf"));
    expect(doc.type).toBe("pdf");
    expect(doc.pages).toBe(3);
    expect(doc.pageStarts).toHaveLength(3);
    const starts = doc.pageStarts as number[];
    expect(doc.text.slice(starts[0], starts[1])).toContain("Chapter One. The return policy");
    expect(doc.text.slice(starts[1], starts[2])).toContain("Chapter Two. Our warranty");
    expect(doc.text.slice(starts[2])).toContain("Chapter Three. Opening hours");
    expect(doc.text.slice(starts[0], starts[1])).not.toContain("Chapter Two");
  });

  it("refuses a PDF with a password", async () => {
    expect(await codeOf(extractFile("locked.pdf", fixture("encrypted.pdf")))).toBe("encrypted");
  });

  it("refuses a PDF without text, as a scan", async () => {
    expect(await codeOf(extractFile("scan.pdf", fixture("blank.pdf")))).toBe("no_text");
  });

  it("refuses a PDF of more than 300 pages before extracting any", async () => {
    expect(await codeOf(extractFile("big.pdf", blankPdf(301)))).toBe("too_many_pages");
    expect(await codeOf(extractFile("ok.pdf", blankPdf(300)))).toBe("no_text");
  });

  it("refuses bytes that are not a PDF, and a PDF that is not one", async () => {
    expect(await codeOf(extractFile("fake.pdf", Buffer.from("this is plain text, not a pdf at all")))).toBe("unsupported_type");
    expect(await codeOf(extractFile("broken.pdf", Buffer.from("%PDF-1.4\nnot really")))).toBe("extraction_failed");
  });
});

describe("extractFile: a DOCX whose directory lies", () => {
  it("ends as an extraction failure, not a crash of this process, when the sizes it declares are small and the data is huge", async () => {
    // The directory passes the check (4 KB declared, far from any limit) but the deflate stream holds 160 MB:
    // the parent cannot know, so the child's limits are what stops it.
    const huge = buildZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "word/document.xml", data: Buffer.alloc(160 * 1024 * 1024, 0x20), declared: { uncompressed: 4_000 } },
    ]);
    expect(huge.length).toBeLessThan(1024 * 1024);
    const outcome = await codeOf(extractFile("lying.docx", huge));
    expect(["extraction_failed", "extraction_timeout"]).toContain(outcome);
  }, 90_000);
});

describe("extractFile: DOCX", () => {
  it("converts headings, lists and tables to Markdown and warns about tables and images", async () => {
    const doc = await extractFile("guide.docx", fixture("guide.docx"));
    expect(doc.type).toBe("docx");
    expect(doc.text).toContain("# Product guide");
    expect(doc.text).toContain("## Sizes");
    expect(doc.text).toContain("- Small fits shoe sizes 36 to 38");
    expect(doc.text).toContain("Size | Length\nM | 27 cm\nL | 29 cm");
    expect(doc.text).toContain("## Care & storage");
    expect(doc.warnings.toSorted()).toEqual(["images_lost", "tables_lost"]);
    expect(doc.pages).toBeNull();
  });

  it("rejects a zip bomb before starting the child", async () => {
    const bomb = buildZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "word/document.xml", data: Buffer.alloc(60 * 1024 * 1024) },
    ]);
    expect(await codeOf(extractFile("bomb.docx", bomb))).toBe("docx_rejected");
  });

  it("rejects a zip that is not a Word file the child can read, and one whose directory is damaged", async () => {
    expect(await codeOf(extractFile("empty.docx", buildZip([{ name: "a.txt", data: Buffer.from("hello") }])))).toBe("extraction_failed");
    expect(await codeOf(extractFile("cut.docx", Buffer.from("PK\x03\x04 garbage that is not a central directory")))).toBe("docx_rejected");
  });

  it("refuses an old binary Word file", async () => {
    expect(await codeOf(extractFile("old.docx", Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])))).toBe("unsupported_type");
  });
});

describe("extractFile: text and limits", () => {
  const body = "A line of useful text about shipping and returns. ".repeat(4);

  it("reads UTF-8 and Windows-1252 .txt and .md files", async () => {
    expect((await extractFile("a.txt", Buffer.from(`café ${body}`, "utf8"))).text).toMatch(/^café /);
    const latin1 = Buffer.concat([Buffer.from("caf"), Buffer.from([0xe9, 0x20]), Buffer.from(body)]);
    const doc = await extractFile("b.MD", latin1);
    expect(doc.text).toMatch(/^café /);
    expect(doc.type).toBe("md");
  });

  it("decides the type by extension and by the first bytes", async () => {
    expect(fileTypeOf("a.txt")).toBe("txt");
    expect(fileTypeOf("noext")).toBeNull();
    expect(await codeOf(extractFile("a.doc", Buffer.from(body)))).toBe("unsupported_type");
    expect(await codeOf(extractFile("a.txt", fixture("normal.pdf")))).toBe("unsupported_type");
    expect(await codeOf(extractFile("a.txt", fixture("guide.docx")))).toBe("unsupported_type");
    expect(await codeOf(extractFile("a.txt", Buffer.from(`${body}\u0000\u0000`)))).toBe("unsupported_type");
  });

  it("checks the size of each type before extracting", async () => {
    expect(await codeOf(extractFile("a.txt", Buffer.alloc(2 * 1024 * 1024 + 1, 0x61)))).toBe("too_large");
    expect(await codeOf(extractFile("a.pdf", Buffer.alloc(20 * 1024 * 1024 + 1)))).toBe("too_large");
    expect(await codeOf(extractFile("a.docx", Buffer.alloc(10 * 1024 * 1024 + 1)))).toBe("too_large");
  });

  it("refuses text with fewer than 100 useful characters, and more than a million", async () => {
    expect(await codeOf(extractFile("a.txt", Buffer.from("just a few words")))).toBe("no_text");
    expect(await codeOf(extractFile("a.txt", Buffer.from(body)))).toBe("no error");
    const big = Buffer.from(`${"x".repeat(99)} \n`.repeat(10_100));
    expect(big.length).toBeLessThan(2 * 1024 * 1024);
    expect(await codeOf(extractFile("a.txt", big))).toBe("too_much_text");
  });
});

describe("prepareText", () => {
  it("accepts short pasted text, normalizes it, and refuses empty or too long text", () => {
    expect(prepareText("Open 9-5\r\n\r\n\r\n\r\nMon-Fri")).toMatchObject({ type: "text", text: "Open 9-5\n\nMon-Fri", pages: null });
    expect(() => prepareText(" \n ")).toThrowError(expect.objectContaining({ code: "no_text" }));
    expect(() => prepareText("x".repeat(200_001))).toThrowError(expect.objectContaining({ code: "too_large" }));
    expect(prepareText("x".repeat(200_000)).text).toHaveLength(200_000);
  });
});
