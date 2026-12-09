// The extraction child (KNO-D2). Reads one PDF or DOCX from stdin and writes one JSON ChildResult to
// stdout; the parent starts it with an empty environment, a 256 MB heap and a 30 s deadline.
//
// Two ways to run it: bundled by vite.cli.config.ts as cli/knowledge-extract.mjs (the image), or as this
// source file with Node's type stripping (development, tests). For the second, everything it imports is
// relative with an explicit .ts extension, uses erasable syntax only, and imports nothing from "@/".
import { writeFileSync } from "node:fs";

import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

import { KNOWLEDGE_LIMITS } from "../limits.ts";
import { walkHtml } from "./html.ts";
import type { ChildFailure, ChildResult } from "./protocol.ts";

const BATCH_PAGES = 50;
const silent = () => {};

class Refused extends Error {
  readonly code: ChildFailure;
  constructor(code: ChildFailure) {
    super(code);
    this.code = code;
  }
}

async function readStdin(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function extractPdf(input: Buffer): Promise<ChildResult> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(input));
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === "PasswordException") throw new Refused("encrypted");
    throw error;
  }
  if (pdf.numPages > KNOWLEDGE_LIMITS.pdfPages) throw new Refused("too_many_pages");
  const pages: string[] = [];
  let characters = 0;
  for (let first = 1; first <= pdf.numPages; first += BATCH_PAGES) {
    const numbers = Array.from({ length: Math.min(BATCH_PAGES, pdf.numPages - first + 1) }, (_unused, offset) => first + offset);
    const { text } = await extractText(pdf, { mergePages: false, pages: numbers });
    for (const page of text) {
      characters += page.length;
      pages.push(page);
    }
    if (characters > KNOWLEDGE_LIMITS.extractedChars) throw new Refused("too_much_text");
  }
  return { ok: true, kind: "pdf", pages };
}

async function extractDocx(input: Buffer): Promise<ChildResult> {
  // Images are counted by the HTML walk and never read: the converter only hands back an empty source.
  const converted = await mammoth.convertToHtml(
    { buffer: input },
    { convertImage: mammoth.images.imgElement(async () => ({ src: "" })), externalFileAccess: false },
  );
  const { markdown, tables, images } = walkHtml(converted.value);
  if (markdown.length > KNOWLEDGE_LIMITS.extractedChars) throw new Refused("too_much_text");
  return {
    ok: true,
    kind: "docx",
    markdown,
    warnings: [...(tables > 0 ? (["tables_lost"] as const) : []), ...(images > 0 ? (["images_lost"] as const) : [])],
  };
}

async function main(): Promise<ChildResult> {
  // Best effort: ask the kernel to kill this process before the app if memory runs out. Raising the
  // own score needs no privilege; a system without /proc just skips it.
  try {
    writeFileSync("/proc/self/oom_score_adj", "1000");
  } catch {
    // not Linux, or not writable
  }
  // The PDF library logs warnings with console.log; stdout carries the result and nothing else.
  Object.assign(console, { log: silent, info: silent, warn: silent, debug: silent });

  const type = process.argv[2];
  try {
    const input = await readStdin();
    if (type === "pdf") return await extractPdf(input);
    if (type === "docx") return await extractDocx(input);
    return { ok: false, code: "extraction_failed" };
  } catch (error) {
    return { ok: false, code: error instanceof Refused ? error.code : "extraction_failed" };
  }
}

const result = await main();
process.stdout.write(JSON.stringify(result), () => process.exit(0));
