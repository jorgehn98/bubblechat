// The extraction child (KNO-D2). Reads one PDF or DOCX from stdin and writes one JSON ChildResult to
// stdout; the parent starts it with an empty environment, a 256 MB heap, a 30 s deadline and Node's
// permission model (it can read only its own files). The parent raises its oom score from outside.
//
// Two ways to run it: bundled by vite.cli.config.ts as cli/knowledge-extract.mjs (the image), or as this
// source file with Node's type stripping (development, tests). For the second, everything it imports is
// relative with an explicit .ts extension, uses erasable syntax only, and imports nothing from "@/".
import mammoth from "mammoth";
// @ts-expect-error -- mammoth's own zip reader, which it publishes without types.
import { openZip } from "mammoth/lib/unzip.js";
import { extractText, getDocumentProxy } from "unpdf";

import { KNOWLEDGE_LIMITS } from "../limits.ts";
import { hasHiddenText, hiddenStyles } from "./hidden.ts";
import { walkHtml } from "./html.ts";
import type { ChildFailure, ChildResult, DocxWarning } from "./protocol.ts";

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

/** What mammoth reads the parts of a DOCX with. */
interface DocxFile {
  read(name: string, encoding?: string): Promise<unknown>;
}

// mammoth drops these elements with the text inside them, and says so in a message. Its other messages (unknown
// styles, mostly) come with ordinary documents and lose nothing.
const LOST_CONTENT = /^An unrecognised element was ignored: (?:w:(?:fldSimple|bdo|dir)|\{[^}]*\/math\}oMath(?:Para)?)$/;

async function extractDocx(input: Buffer): Promise<ChildResult> {
  // mammoth does not say which text is hidden, so its parts are looked at as it reads them: the styles always come
  // before the bodies that use them, and nothing is unpacked or kept twice. Comments are read but not extracted.
  const file = (await openZip({ buffer: input })) as DocxFile;
  let styles: ReadonlySet<string> = new Set();
  let hidden = false;
  const watched: DocxFile = {
    ...file,
    read: async (name, encoding) => {
      const content = await file.read(name, encoding);
      if (typeof content === "string") {
        if (content.includes("<w:styles")) styles = hiddenStyles(content);
        else if (/<w:(?:document|footnotes|endnotes)[\s>]/.test(content)) hidden ||= hasHiddenText(content, styles);
      }
      return content;
    },
  };
  // Images are counted by the HTML walk and never read: the converter only hands back an empty source.
  const converted = await mammoth.convertToHtml({ file: watched } as unknown as Parameters<typeof mammoth.convertToHtml>[0], {
    convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
    externalFileAccess: false,
    // Dropped by default, which joins the words around them.
    styleMap: ["br[type='page'] => br", "br[type='column'] => br"],
  });
  const { markdown, tables, images } = walkHtml(converted.value);
  if (markdown.length > KNOWLEDGE_LIMITS.extractedChars) throw new Refused("too_much_text");
  const warnings: DocxWarning[] = [];
  if (tables > 0) warnings.push("tables_lost");
  if (images > 0) warnings.push("images_lost");
  if (converted.messages.some(({ message }) => LOST_CONTENT.test(message))) warnings.push("content_lost");
  if (hidden) warnings.push("hidden_text");
  return { ok: true, kind: "docx", markdown, warnings };
}

async function main(): Promise<ChildResult> {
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
