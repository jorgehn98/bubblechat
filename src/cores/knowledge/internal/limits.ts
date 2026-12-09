// Leaf module: the extraction child imports it with plain node, so it imports nothing.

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

/** Fewer non-blank characters than this and a file has no text worth indexing (a scan, an empty export). */
export const MIN_USEFUL_CHARS = 100;

/** The embedding model and its dimensions: chunks of any other model are never searched (KNO-D6). */
export const EMBEDDING_MODEL = "qwen/qwen3-embedding-8b";
export const EMBEDDING_DIMENSIONS = 1536;
