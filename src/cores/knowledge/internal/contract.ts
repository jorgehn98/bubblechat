import { DomainError } from "@/platform/domain";

export { KNOWLEDGE_LIMITS } from "./limits";

export type DocumentType = "text" | "txt" | "md" | "pdf" | "docx";
/**
 * `queued`: a PDF or DOCX that waits for its turn to be read, or is being read (KNO-D2).
 * `replacing`: derived, a ready document whose new version is queued or processing (it still answers). A document that
 * no longer answers (a reindex running or failed) with a new version processing shows as `processing`.
 */
export type DocumentStatus = "queued" | "processing" | "ready" | "failed" | "replacing";
export type DocumentWarning = "tables_lost" | "images_lost" | "content_lost" | "hidden_text" | "truncated";

/** Why addText/addFile refused a document; nothing is stored. */
export type AddDocumentErrorCode =
  | "too_large"
  | "too_many_pages"
  | "encrypted"
  | "no_text"
  | "too_much_text"
  | "unsupported_type"
  | "docx_rejected"
  | "extraction_failed"
  | "extraction_timeout"
  /** The user already has a file uploading: try again in a moment. */
  | "extraction_busy"
  /** The user already has QUEUED_PER_USER files waiting for their turn to be read: try again when some have been. */
  | "too_many_queued";

/** Why the text of a queued PDF or DOCX could not be read: the same reasons addFile refuses a file, now found after it was accepted. */
export type ExtractionErrorCode = Exclude<AddDocumentErrorCode, "extraction_busy" | "too_many_queued">;

const EXTRACTION_ERROR_CODES: ReadonlySet<string> = new Set<ExtractionErrorCode>([
  "too_large",
  "too_many_pages",
  "encrypted",
  "no_text",
  "too_much_text",
  "unsupported_type",
  "docx_rejected",
  "extraction_failed",
  "extraction_timeout",
]);

/** True for a failure of the extraction: the document has no text and the file is gone, so it can only be uploaded again, not retried. */
export const isExtractionError = (code: string | null): code is ExtractionErrorCode => code !== null && EXTRACTION_ERROR_CODES.has(code);

/** Why an accepted document failed to process (DocumentSummary.errorCode); the text is kept and it can be retried. */
export type IngestErrorCode =
  /** OpenRouter refused or failed the embeddings after the retries. */
  | "models.call_failed"
  /** No OpenRouter key is configured for the bot's client. */
  | "models.missing_key"
  /** The ingest job could not be queued. */
  | "ingest_not_queued"
  /** An unexpected failure on every attempt (a lost database connection, a bug): not the model's fault. */
  | "ingest_failed"
  /** Every attempt was spent without an outcome: the jobs were lost or never finished (the sweep, KNO-D11). */
  | "stuck";

export class AddDocumentError extends DomainError {
  declare readonly code: AddDocumentErrorCode;
  // Not useless: it narrows the code the panel switches on to the codes above.
  // oxlint-disable-next-line eslint/no-useless-constructor
  constructor(code: AddDocumentErrorCode) {
    super(code);
  }
}

/**
 * What addText and addFile hand back: the id of the new document and nothing else, so that the commands a
 * client user may call return no data (guardian 5). Its state, which queueing may already have set to
 * `failed`, is read with getDocument.
 */
export interface AddedDocument {
  id: string;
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
  /** Code of a failed extraction or ingest. */
  errorCode: IngestErrorCode | ExtractionErrorCode | null;
  /** Set when this row is a new version of a ready document still answering. */
  replacesId: string | null;
  /**
   * The document, or the new version that is replacing it, has been processing for hours: its job is lost
   * and `retryDocument` will queue it again. Only then; a document that is merely slow is not stale.
   */
  stale: boolean;
  /**
   * Ready, but its vectors are of another embedding model than the current one (the model changed with an upgrade):
   * search does not read it until the operator runs `reindex-knowledge` (KNO-D12).
   */
  outdated: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDetail extends DocumentSummary {
  warnings: DocumentWarning[];
  /** Embedding model and dimensions of the ready chunks, e.g. "qwen/qwen3-embedding-8b · 1536". */
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  /**
   * Name of the panel user who added it. Always null for now: the access core has no lookup of a name by
   * id yet (KNO-D9); the id is stored in `created_by`. The panel then says only when it was added.
   */
  createdBy: string | null;
  /** The first KNOWLEDGE_LIMITS.previewChars characters of the text. */
  preview: string;
}

export interface KnowledgeOverview {
  botId: string;
  agentEnabled: boolean;
  /** Enabled and with chunks search reads, as `agentStatus` says: also while a reindex keeps the old ones (KNO-D12). */
  inUse: boolean;
  documents: number;
  /** The chunks search reads: those of a document being reindexed or replaced count too, its new ones once they replace them. */
  chunks: number;
  failed: number;
  /** Ready documents whose vectors are of another embedding model (`DocumentSummary.outdated`). */
  outdated: number;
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
