import { AddDocumentError, type DocumentType, type DocumentWarning } from "../contract";
import { KNOWLEDGE_LIMITS } from "../limits";
import { decodeText, hasUsefulText, normalizeText, usefulChars } from "../text";
import { runChild, type RunOptions } from "./run";
import { zipLooksSafe } from "./zip";

export interface ExtractedDocument {
  type: DocumentType;
  text: string;
  /** PDF only. */
  pages: number | null;
  /** Offset in `text` where each page starts (PDF only). */
  pageStarts: number[] | null;
  warnings: DocumentWarning[];
}

type FileType = Exclude<DocumentType, "text">;

const EXTENSIONS: Record<string, FileType> = { ".txt": "txt", ".md": "md", ".pdf": "pdf", ".docx": "docx" };
const SIZE_LIMITS: Record<FileType, number> = {
  txt: KNOWLEDGE_LIMITS.txtBytes,
  md: KNOWLEDGE_LIMITS.mdBytes,
  pdf: KNOWLEDGE_LIMITS.pdfBytes,
  docx: KNOWLEDGE_LIMITS.docxBytes,
};

export function fileTypeOf(fileName: string): FileType | null {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? null : (EXTENSIONS[fileName.slice(dot).toLowerCase()] ?? null);
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]) => signature.every((byte, index) => bytes[index] === byte);
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04

/** Text that is not worth indexing and text that is too big, as the refusals the panel shows. */
function checked(text: string, { requireUseful }: { requireUseful: boolean }): string {
  if (text.length > KNOWLEDGE_LIMITS.extractedChars) throw new AddDocumentError("too_much_text");
  if (requireUseful ? !hasUsefulText(text) : usefulChars(text) === 0) throw new AddDocumentError("no_text");
  return text;
}

/** Pasted text: a name and the text itself, nothing to extract. */
export function prepareText(text: string): ExtractedDocument {
  if (text.length > KNOWLEDGE_LIMITS.textChars) throw new AddDocumentError("too_large");
  return { type: "text", text: checked(normalizeText(text), { requireUseful: false }), pages: null, pageStarts: null, warnings: [] };
}

/**
 * The cheap refusals that need no extraction: the type comes from the extension and must agree with the first
 * bytes, the size is within its type's limit and a DOCX's zip directory is safe (KNO-D3, KNO-D4). Returns the type.
 */
export function screenFile(fileName: string, bytes: Uint8Array): FileType {
  const type = fileTypeOf(fileName);
  if (type === null) throw new AddDocumentError("unsupported_type");
  if (bytes.length > SIZE_LIMITS[type]) throw new AddDocumentError("too_large");
  if (type === "pdf" && !startsWith(bytes, PDF_MAGIC)) throw new AddDocumentError("unsupported_type");
  if (type === "docx") {
    if (!startsWith(bytes, ZIP_MAGIC)) throw new AddDocumentError("unsupported_type");
    if (!zipLooksSafe(bytes)) throw new AddDocumentError("docx_rejected");
  }
  return type;
}

/** Extracts the text of an uploaded file after the checks of `screenFile`, which it repeats: the queued job reads bytes it stored earlier. */
export async function extractFile(fileName: string, bytes: Uint8Array, options: RunOptions = {}): Promise<ExtractedDocument> {
  const type = screenFile(fileName, bytes);

  if (type === "txt" || type === "md") {
    // A binary file renamed .txt: a PDF or zip header, or NUL bytes (UTF-16 text decodes to garbage with them).
    if (startsWith(bytes, PDF_MAGIC) || startsWith(bytes, ZIP_MAGIC) || bytes.subarray(0, 8192).includes(0)) {
      throw new AddDocumentError("unsupported_type");
    }
    const text = checked(normalizeText(decodeText(bytes)), { requireUseful: true });
    return { type, text, pages: null, pageStarts: null, warnings: [] };
  }

  if (type === "pdf") {
    const { pages } = (await runChild("pdf", bytes, options)) as { pages: string[] };
    // Each page is normalized on its own so the offsets where pages start stay exact.
    let text = "";
    const pageStarts: number[] = [];
    for (const raw of pages) {
      const page = normalizeText(raw);
      if (text !== "" && page !== "") text += "\n\n";
      pageStarts.push(text.length);
      text += page;
      if (text.length > KNOWLEDGE_LIMITS.extractedChars) throw new AddDocumentError("too_much_text");
    }
    return { type, text: checked(text, { requireUseful: true }), pages: pages.length, pageStarts, warnings: [] };
  }

  const result = await runChild("docx", bytes, options);
  const { markdown, warnings } = result as { markdown: string; warnings: DocumentWarning[] };
  return { type, text: checked(normalizeText(markdown), { requireUseful: true }), pages: null, pageStarts: null, warnings };
}
