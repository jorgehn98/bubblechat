import { and, eq, lt, sql } from "drizzle-orm";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record as logEvent, type IdRecord } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { knoDocuments, knoUploads } from "../schema";
import { AddDocumentError, type DocumentType, type ExtractionErrorCode } from "./contract";
import { extractQueuedFile } from "./extract/extract";
import { ExtractionError } from "./extract/run";
import { INGEST_ATTEMPTS, INGEST_RETRIES, queueIngest } from "./ingest";
import { EXTRACTIONS_AT_ONCE } from "./limits";

export const extractJob = {
  name: "knowledge.extract",
  // That many workers poll this queue, so that many children run in the instance and the rest of the files wait
  // their turn as queued documents (KNO-D2). A child is cut at 30 s, far under the expiry.
  // `stately` with the document as key: the sweep sending again a file that is only waiting its turn does not queue a second job.
  options: { policy: "stately", localConcurrency: EXTRACTIONS_AT_ONCE, retryLimit: INGEST_RETRIES, retryDelay: 30, retryBackoff: true, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

/** Sends the extraction job of a queued document. False, with only a code logged, when the queue did not take it, or already holds one for the document. */
export async function sendExtract(documentId: string): Promise<boolean> {
  try {
    if ((await sendJob(extractJob.name, { documentId }, { singletonKey: documentId })) !== null) return true;
    console.error(`Knowledge extraction of ${documentId} got no new job (one may be queued already)`);
  } catch (error) {
    console.error(`Knowledge extraction of ${documentId} could not be queued: ${safeErrorCode(error)}`);
  }
  return false;
}

interface Pending {
  id: string;
  botId: string;
  clientId: string;
  name: string;
  type: DocumentType;
  attempts: number;
}

/**
 * The `knowledge.extract` job (KNO-D2). Idempotent, like the ingest: a document that is missing, no longer
 * queued or out of attempts is left alone. Reads the stored file with the extraction child, keeps the text, drops
 * the file and hands the document to the ingest; a file that cannot be read fails the document with the reason
 * as its code, and the file is dropped all the same.
 */
export async function extractQueued(data: IdRecord, db: Db = getDb()): Promise<void> {
  const documentId = data.documentId;
  if (!isUuid(documentId)) return;
  const [pending] = await db
    .update(knoDocuments)
    .set({ ingestAttempts: sql`${knoDocuments.ingestAttempts} + 1`, updatedAt: sql`now()` })
    .where(and(eq(knoDocuments.id, documentId), eq(knoDocuments.status, "queued"), lt(knoDocuments.ingestAttempts, INGEST_ATTEMPTS)))
    .returning({
      id: knoDocuments.id,
      botId: knoDocuments.botId,
      clientId: knoDocuments.clientId,
      name: knoDocuments.name,
      type: knoDocuments.type,
      attempts: knoDocuments.ingestAttempts,
    });
  if (!pending) return;
  try {
    const [upload] = await db.select({ bytes: knoUploads.bytes }).from(knoUploads).where(eq(knoUploads.documentId, documentId));
    // Not possible while the document is queued; there is nothing to read if it happens.
    if (!upload) throw new AddDocumentError("extraction_failed");
    const extracted = await extractQueuedFile(pending.type, upload.bytes);
    const stored = await db.transaction(async (tx) => {
      const updated = await tx
        .update(knoDocuments)
        .set({
          status: "processing",
          text: extracted.text,
          characters: extracted.text.length,
          pages: extracted.pages,
          pageStarts: extracted.pageStarts,
          warnings: extracted.warnings,
          ingestAttempts: 0,
          updatedAt: sql`now()`,
        })
        // Deleted, or replaced by a newer upload of the same name, while it was being read.
        .where(and(eq(knoDocuments.id, documentId), eq(knoDocuments.status, "queued")))
        .returning({ id: knoDocuments.id });
      await tx.delete(knoUploads).where(eq(knoUploads.documentId, documentId));
      return updated.length > 0;
    });
    if (stored) await queueIngest(documentId);
  } catch (error) {
    if (error instanceof AddDocumentError) return failExtraction(db, pending, error);
    if (pending.attempts < INGEST_ATTEMPTS) throw error;
    // Logged with a code only, never the error, which may carry the file's name.
    console.error(`Knowledge extraction of ${documentId} failed: ${safeErrorCode(error)}`);
    await failExtraction(db, pending, new AddDocumentError("extraction_failed"));
  }
}

/** The document fails with the reason as its code and loses its file; a broken file or image is also an event, with numbers and names only. */
async function failExtraction(db: Db, document: Pending, error: AddDocumentError): Promise<void> {
  const code = error.code as ExtractionErrorCode;
  const failed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(knoDocuments)
      .set({ status: "failed", errorCode: code, updatedAt: sql`now()` })
      .where(and(eq(knoDocuments.id, document.id), eq(knoDocuments.status, "queued")))
      .returning({ id: knoDocuments.id });
    await tx.delete(knoUploads).where(eq(knoUploads.documentId, document.id));
    return rows.length > 0;
  });
  if (!failed || (code !== "extraction_failed" && code !== "extraction_timeout")) return;
  await logEvent({
    level: "error",
    code: "knowledge.extraction_failed",
    clientId: document.clientId,
    subjectType: "bot",
    subjectId: document.botId,
    // Numbers and names only: how the child ended tells a broken image from a hostile file.
    data: { errorCode: code, ...(error instanceof ExtractionError ? { exitCode: error.exit.code, signal: error.exit.signal, spawnError: error.exit.spawnError } : {}) },
  });
}
