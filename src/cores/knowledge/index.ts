// CONTRACT STUB (T23). The core writer replaces the bodies, keeping these exports and signatures.
// The panel codes against them. Remove this comment when the core lands.
import type { Page } from "@/platform/db";
import { DomainError, type AdminScope, type Scope } from "@/platform/domain";

export const KNOWLEDGE_LIMITS = {
  /** Pasted text, in characters. */
  textChars: 200_000,
  /** Document name, in characters. */
  nameChars: 200,
  txtBytes: 2 * 1024 * 1024,
  mdBytes: 2 * 1024 * 1024,
  pdfBytes: 20 * 1024 * 1024,
  pdfPages: 300,
  docxBytes: 10 * 1024 * 1024,
  /** The largest file of any type: what an upload route may read. */
  maxUploadBytes: 20 * 1024 * 1024,
  extractedChars: 1_000_000,
  documentsPerBot: 200,
  chunksPerBot: 20_000,
  /** Characters of extracted text getDocument returns for the preview. */
  previewChars: 5_000,
} as const;

export type DocumentType = "text" | "txt" | "md" | "pdf" | "docx";
/** `replacing`: derived, a ready document whose new version is processing (it still answers). */
export type DocumentStatus = "processing" | "ready" | "failed" | "replacing";
export type DocumentWarning = "tables_lost" | "images_lost" | "truncated";

/** Why addText/addFile refused a document; nothing is stored. */
export type AddDocumentErrorCode =
  | "too_large"
  | "too_many_pages"
  | "encrypted"
  | "no_text"
  | "too_much_text"
  | "unsupported_type"
  | "too_many_documents"
  | "too_many_chunks"
  | "docx_rejected"
  | "extraction_failed"
  | "extraction_timeout"
  /** Another extraction is running and the queue is full: try again in a moment. */
  | "extraction_busy";

/** Why an accepted document failed to process (DocumentSummary.errorCode); the text is kept and it can be retried. */
export type IngestErrorCode =
  /** OpenRouter refused or failed the embeddings after the retries. */
  | "models.call_failed"
  /** No OpenRouter key is configured for the bot's client. */
  | "models.missing_key"
  /** With this document the bot would pass KNOWLEDGE_LIMITS.chunksPerBot. */
  | "too_many_chunks"
  /** The ingest job could not be queued. */
  | "ingest_not_queued";

export class AddDocumentError extends DomainError {
  declare readonly code: AddDocumentErrorCode;
  constructor(code: AddDocumentErrorCode) {
    super(code);
  }
}

export interface DocumentSummary {
  id: string;
  botId: string;
  name: string;
  type: DocumentType;
  status: DocumentStatus;
  bytes: number | null;
  pages: number | null;
  characters: number;
  /** Chunks stored (0 while processing). */
  chunks: number;
  /** Code of a failed ingest. */
  errorCode: IngestErrorCode | null;
  /** Set when this row is a new version of a ready document still answering. */
  replacesId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDetail extends DocumentSummary {
  warnings: DocumentWarning[];
  /** Embedding model and dimensions of the ready chunks, e.g. "qwen/qwen3-embedding-8b · 1536". */
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  /** Name of the panel user who added it (null when the account no longer exists). */
  createdBy: string | null;
  /** The first KNOWLEDGE_LIMITS.previewChars characters of the text. */
  preview: string;
}

export interface KnowledgeOverview {
  botId: string;
  agentEnabled: boolean;
  /** Enabled and at least one ready document. */
  inUse: boolean;
  documents: number;
  chunks: number;
  failed: number;
}

export interface KnowledgeHit {
  documentId: string;
  documentName: string;
  /** Heading path, e.g. ["Guide", "Sizes"]. */
  section: string[];
  /** PDF page where the chunk starts. */
  page: number | null;
  content: string;
  score: number;
}

export interface ListDocumentsInput {
  botId: string;
  cursor?: string;
  limit: number;
}

const todo = (): never => {
  throw new Error("knowledge: not implemented yet");
};

export async function addText(_scope: Scope, _input: { botId: string; name: string; text: string }): Promise<DocumentSummary> {
  return todo();
}
export async function addFile(_scope: Scope, _input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<DocumentSummary> {
  return todo();
}
export async function retryDocument(_scope: Scope, _documentId: string): Promise<void> {
  return todo();
}
export async function deleteDocument(_scope: Scope, _documentId: string): Promise<void> {
  return todo();
}
export async function setAgentEnabled(_scope: AdminScope, _botId: string, _enabled: boolean): Promise<void> {
  return todo();
}
export async function listDocuments(_scope: Scope, _input: ListDocumentsInput): Promise<Page<DocumentSummary>> {
  return todo();
}
export async function getDocument(_scope: Scope, _documentId: string): Promise<DocumentDetail | null> {
  return todo();
}
/** Null when the scope cannot see the bot. */
export async function getOverview(_scope: Scope, _botId: string): Promise<KnowledgeOverview | null> {
  return todo();
}
export async function agentStatus(_botId: string): Promise<{ enabled: boolean; inUse: boolean }> {
  return todo();
}
export async function search(_botId: string, _query: string, _options: { conversationId?: string }): Promise<KnowledgeHit[]> {
  return todo();
}
