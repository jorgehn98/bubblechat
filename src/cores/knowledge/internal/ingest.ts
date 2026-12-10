import { and, eq, lt, sql } from "drizzle-orm";

import { agentConfig } from "@/cores/bots";
import { embed, MissingApiKeyError, ModelCallError } from "@/cores/models";
import { getDb, safeErrorCode, type Db, type Executor } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record, type IdRecord } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { knoChunks, knoDocuments } from "../schema";
import { chunkDocument, embeddingInput, type Chunk } from "./chunk";
import type { DocumentType, IngestErrorCode } from "./contract";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, KNOWLEDGE_LIMITS } from "./limits";
import { lockBot, readyChunks } from "./store";
import { normalizeSearchText } from "./text";
import { queueVacuum } from "./vacuum";

/** pg-boss retries 3 times after the first attempt; the last one marks the document failed instead of throwing. */
export const INGEST_RETRIES = 3;
export const INGEST_ATTEMPTS = INGEST_RETRIES + 1;
export const EMBED_BATCH = 64;
const INSERT_BATCH = 200;

export const ingestJob = {
  name: "knowledge.ingest",
  // Embedding a large document takes many requests; the delay is the first wait and grows exponentially with each retry (pg-boss's backoff).
  options: { retryLimit: INGEST_RETRIES, retryDelay: 30, retryBackoff: true, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** A failure the job does not retry. */
class IngestFailure extends Error {
  constructor(readonly code: IngestErrorCode) {
    super(code);
  }
}

/** HTTP statuses of OpenRouter that repeating the same request will not fix, except for rate limiting and timeouts. */
const PERMANENT_MODEL_CODE = /^(http_4(?!08$|29$)\d\d|dimensions_mismatch|order_mismatch)$/;

function failureOf(error: unknown): { code: IngestErrorCode; permanent: boolean } {
  if (error instanceof IngestFailure) return { code: error.code, permanent: true };
  if (error instanceof MissingApiKeyError) return { code: "models.missing_key", permanent: true };
  if (error instanceof ModelCallError) return { code: "models.call_failed", permanent: PERMANENT_MODEL_CODE.test(error.code) };
  // Anything else (a lost connection) is retried and, on the last attempt, reported as a generic failure.
  return { code: "ingest_failed", permanent: false };
}

/**
 * Sends the ingest job of a document. False, with only a code logged, when the queue did not take it: it
 * threw, or it answered with no job.
 */
export async function sendIngest(documentId: string): Promise<boolean> {
  try {
    if ((await sendJob(ingestJob.name, { documentId }, { singletonKey: documentId })) !== null) return true;
    console.error(`Knowledge ingest of ${documentId} was not queued: no job`);
  } catch (error) {
    console.error(`Knowledge ingest of ${documentId} could not be queued: ${safeErrorCode(error)}`);
  }
  return false;
}

export async function markFailed(db: Executor, documentId: string, code: IngestErrorCode): Promise<boolean> {
  const failed = await db
    .update(knoDocuments)
    .set({ status: "failed", errorCode: code, updatedAt: sql`now()` })
    .where(and(eq(knoDocuments.id, documentId), eq(knoDocuments.status, "processing")))
    .returning({ botId: knoDocuments.botId, clientId: knoDocuments.clientId });
  const [row] = failed;
  if (row) {
    // Ids and a code only (KNO-D4).
    await record({
      level: "error",
      code: "knowledge.ingest_failed",
      clientId: row.clientId,
      subjectType: "knowledge_document",
      subjectId: documentId,
      data: { botId: row.botId, errorCode: code },
    });
  }
  return row !== undefined;
}

interface Pending {
  id: string;
  botId: string;
  clientId: string;
  name: string;
  type: DocumentType;
  text: string;
  pageStarts: number[] | null;
  attempts: number;
}

/**
 * The `knowledge.ingest` job. Idempotent: a document that is missing, no longer processing or out of
 * attempts is left alone. Each run counts as an attempt and sets `updated_at`, which is how the sweep
 * tells a running one from a lost one (KNO-D11). Chunks it, embeds the chunks in batches and, in one transaction, stores them, marks the
 * document ready and deletes the version it replaces; if anything fails before that, the old version
 * keeps answering (KNO-D5).
 */
export async function ingest(data: IdRecord, db: Db = getDb()): Promise<void> {
  const documentId = data.documentId;
  if (!isUuid(documentId)) return;
  const [pending] = await db
    .update(knoDocuments)
    .set({ ingestAttempts: sql`${knoDocuments.ingestAttempts} + 1`, updatedAt: sql`now()` })
    // A duplicate or late job past the budget does nothing: the sweep fails the document.
    .where(and(eq(knoDocuments.id, documentId), eq(knoDocuments.status, "processing"), lt(knoDocuments.ingestAttempts, INGEST_ATTEMPTS)))
    .returning({
      id: knoDocuments.id,
      botId: knoDocuments.botId,
      clientId: knoDocuments.clientId,
      name: knoDocuments.name,
      type: knoDocuments.type,
      text: knoDocuments.text,
      pageStarts: knoDocuments.pageStarts,
      attempts: knoDocuments.ingestAttempts,
    });
  if (!pending) return;
  try {
    await ingestDocument(db, pending);
  } catch (error) {
    const { code, permanent } = failureOf(error);
    if (!permanent && pending.attempts < INGEST_ATTEMPTS) throw error;
    // Logged by markFailed with ids and the code; never the error, which may carry text.
    console.error(`Knowledge ingest of ${documentId} failed: ${code} (${safeErrorCode(error)})`);
    try {
      await markFailed(db, documentId, code);
    } catch (markError) {
      // The failure could not be recorded (the database is the likely cause). Do not swallow it: ending the
      // job in error keeps the failure visible in the queue, and the sweep takes the document, still processing.
      console.error(`Knowledge ingest of ${documentId} could not record its failure: ${safeErrorCode(markError)}`);
      throw error;
    }
  }
}

async function ingestDocument(db: Db, document: Pending): Promise<void> {
  const chunks = chunkDocument(document.text, { pageStarts: document.pageStarts, markdown: document.type !== "pdf" });
  const config = await agentConfig(document.botId);
  // A bot that no longer exists takes its documents with it.
  if (!config) return;

  const [current] = await db
    .select({ replacesId: knoDocuments.replacesId })
    .from(knoDocuments)
    .where(eq(knoDocuments.id, document.id));
  if ((await readyChunks(db, document.botId, current?.replacesId ?? null)) + chunks.length > KNOWLEDGE_LIMITS.chunksPerBot) {
    throw new IngestFailure("too_many_chunks");
  }

  const inputs = chunks.map((chunk) => embeddingInput(document.name, chunk));
  const vectors: number[][] = [];
  for (let from = 0; from < inputs.length; from += EMBED_BATCH) {
    const { embeddings } = await embed({
      clientId: document.clientId,
      botId: document.botId,
      model: EMBEDDING_MODEL,
      dimensions: EMBEDDING_DIMENSIONS,
      values: inputs.slice(from, from + EMBED_BATCH),
      privacy: { zdr: config.zdr },
    });
    vectors.push(...embeddings);
    // A long attempt is alive, not lost: the sweep goes by updated_at (KNO-D11).
    await db
      .update(knoDocuments)
      .set({ updatedAt: sql`now()` })
      .where(and(eq(knoDocuments.id, document.id), eq(knoDocuments.status, "processing")));
  }
  await swapIn(db, document, chunks, vectors);
}

/** The one transaction that makes the new version visible and retires the old one. */
async function swapIn(db: Db, document: Pending, chunks: Chunk[], vectors: number[][]): Promise<void> {
  const deletedChunks = await db.transaction(async (tx) => {
    await lockBot(tx, document.botId);
    const [current] = await tx
      .select({ status: knoDocuments.status, replacesId: knoDocuments.replacesId })
      .from(knoDocuments)
      .where(eq(knoDocuments.id, document.id))
      .for("update");
    // Deleted, replaced by a newer upload or already settled while the embeddings were being made.
    if (!current || current.status !== "processing") return false;
    if ((await readyChunks(tx, document.botId, current.replacesId)) + chunks.length > KNOWLEDGE_LIMITS.chunksPerBot) {
      throw new IngestFailure("too_many_chunks");
    }
    // A reindexed document still holds the chunks of the other model (KNO-D12).
    const own = await tx.delete(knoChunks).where(and(eq(knoChunks.botId, document.botId), eq(knoChunks.documentId, document.id)));
    for (let from = 0; from < chunks.length; from += INSERT_BATCH) {
      await tx.insert(knoChunks).values(
        chunks.slice(from, from + INSERT_BATCH).map((chunk, offset) => ({
          documentId: document.id,
          botId: document.botId,
          position: chunk.position,
          headingPath: chunk.headingPath,
          page: chunk.page,
          content: chunk.content,
          searchText: normalizeSearchText(`${chunk.headingPath.join(" ")} ${chunk.content}`),
          embeddingModel: EMBEDDING_MODEL,
          embedding: vectors[from + offset] as number[],
        })),
      );
    }
    // Deleting the old version cascades to its chunks and, through the foreign key, clears replaces_id.
    if (current.replacesId) await tx.delete(knoDocuments).where(eq(knoDocuments.id, current.replacesId));
    await tx
      .update(knoDocuments)
      .set({
        status: "ready",
        errorCode: null,
        embeddingModel: EMBEDDING_MODEL,
        embeddingDimensions: EMBEDDING_DIMENSIONS,
        chunkCount: chunks.length,
        updatedAt: sql`now()`,
      })
      .where(eq(knoDocuments.id, document.id));
    // A version that is replaced has been ready, so it had chunks.
    return own.count > 0 || current.replacesId !== null;
  });
  if (deletedChunks) await queueVacuum();
}
