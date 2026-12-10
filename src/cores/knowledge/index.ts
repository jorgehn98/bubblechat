export { addFile, addText, deleteDocument, retryDocument, setAgentEnabled } from "./internal/add";
export {
  AddDocumentError,
  KNOWLEDGE_LIMITS,
  type AddDocumentErrorCode,
  type AddedDocument,
  type DocumentDetail,
  type DocumentStatus,
  type DocumentSummary,
  type DocumentType,
  type DocumentWarning,
  type IngestErrorCode,
  type KnowledgeHit,
  type KnowledgeOverview,
  type ListDocumentsInput,
} from "./internal/contract";
export { ingest, ingestJob } from "./internal/ingest";
export { agentStatus, getDocument, getOverview, listDocuments } from "./internal/read";
export { countOutdatedEmbeddings, requeueOutdatedEmbeddings } from "./internal/reindex";
export { search } from "./internal/search";
export { requeueStuck, requeueStuckJob } from "./internal/sweep";
export { vacuumChunks, vacuumChunksJob } from "./internal/vacuum";
