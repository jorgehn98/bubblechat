import { and, count, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { record as audit } from "@/platform/audit";
import { getDb, safeErrorCode } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";
import { record as logEvent } from "@/platform/events";
import { sendJob } from "@/platform/jobs";

import { knoDocuments, knoSettings } from "../schema";
import { chunkDocument } from "./chunk";
import { AddDocumentError, KNOWLEDGE_LIMITS, type DocumentSummary } from "./contract";
import { extractFile, prepareText, type ExtractedDocument } from "./extract/extract";
import { ExtractionError } from "./extract/run";
import { ingestJob, markFailed } from "./ingest";
import { guarded, lockBot, readyChunks, staleBefore, summaryColumns, toSummary, visibleBot } from "./store";
import { nameKeyOf, sanitizeName } from "./text";

const nameSchema = z
  .string()
  // A bound on what is cleaned, not on the name: the name's own limit is checked once it is clean.
  .max(KNOWLEDGE_LIMITS.nameChars * 5, "too_long")
  .transform(sanitizeName)
  .pipe(z.string().trim().min(1, "required").max(KNOWLEDGE_LIMITS.nameChars, "too_long"));

const textInputSchema = z.strictObject({ botId: z.string().max(128), name: nameSchema, text: z.string() });
const fileInputSchema = z.strictObject({
  botId: z.string().max(128),
  file: z.strictObject({ name: z.string().max(1_000), bytes: z.instanceof(Uint8Array) }),
});

const subject = (id: string, clientId: string) => ({ type: "knowledge_document", id, clientId });

async function addTextCommand(scope: Scope, input: { botId: string; name: string; text: string }): Promise<DocumentSummary> {
  const { botId, name, text } = parseInput(textInputSchema, input);
  const owner = await visibleBot(scope, botId);
  await assertRoom(botId, name);
  return create(scope, botId, owner.clientId, { name, bytes: null, extracted: prepareText(text) });
}

async function addFileCommand(scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<DocumentSummary> {
  const { botId, file } = parseInput(fileInputSchema, input);
  // Only the last segment: browsers differ on whether the name carries a path.
  const name = parseInput(nameSchema, file.name.split(/[\\/]/).pop() ?? "");
  const owner = await visibleBot(scope, botId);
  // Before the extraction, which is the expensive part: a bot at its limit gets its answer at once.
  await assertRoom(botId, name);
  let extracted: ExtractedDocument;
  try {
    extracted = await extractFile(name, file.bytes);
  } catch (error) {
    if (error instanceof AddDocumentError && (error.code === "extraction_failed" || error.code === "extraction_timeout")) {
      await logEvent({
        level: "error",
        code: "knowledge.extraction_failed",
        clientId: owner.clientId,
        subjectType: "bot",
        subjectId: botId,
        // Numbers and names only: how the child ended tells a broken image from a hostile file.
        data: { errorCode: error.code, ...(error instanceof ExtractionError ? { exitCode: error.exit.code, signal: error.exit.signal, spawnError: error.exit.spawnError } : {}) },
      });
    }
    throw error;
  }
  return create(scope, botId, owner.clientId, { name, bytes: file.bytes.length, extracted });
}

/**
 * Refuses a new document when the bot is at its limit and the name would not replace one. A first look,
 * without the lock, so that no extraction is spent on a refusal; `create` checks again inside the transaction.
 */
async function assertRoom(botId: string, name: string): Promise<void> {
  const nameKey = nameKeyOf(name);
  const [row] = await getDb()
    .select({ total: count(), same: sql<number>`count(*) filter (where ${knoDocuments.nameKey} = ${nameKey})::int` })
    .from(knoDocuments)
    .where(and(eq(knoDocuments.botId, botId), isNull(knoDocuments.replacesId)));
  if ((row?.total ?? 0) >= KNOWLEDGE_LIMITS.documentsPerBot && (row?.same ?? 0) === 0) throw new AddDocumentError("too_many_documents");
}

async function create(
  scope: Scope,
  botId: string,
  clientId: string,
  { name, bytes, extracted }: { name: string; bytes: number | null; extracted: ExtractedDocument },
): Promise<DocumentSummary> {
  const nameKey = nameKeyOf(name);
  const chunks = chunkDocument(extracted.text, { pageStarts: extracted.pageStarts, markdown: extracted.type !== "pdf" }).length;

  const created = await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const same = await tx
      .select({ id: knoDocuments.id, status: knoDocuments.status, chunks: knoDocuments.chunkCount })
      .from(knoDocuments)
      .where(and(eq(knoDocuments.botId, botId), eq(knoDocuments.nameKey, nameKey)));
    const ready = same.find((row) => row.status === "ready") ?? null;
    // A pending or failed replacement, or a failed or processing first version, is dropped for the new upload.
    const stale = same.filter((row) => row.status !== "ready").map((row) => row.id);
    if (stale.length > 0) await tx.delete(knoDocuments).where(inArray(knoDocuments.id, stale));

    if ((await readyChunks(tx, botId, ready?.id ?? null)) + chunks > KNOWLEDGE_LIMITS.chunksPerBot) throw new AddDocumentError("too_many_chunks");
    if (ready === null) {
      const [live] = await tx
        .select({ total: count() })
        .from(knoDocuments)
        .where(and(eq(knoDocuments.botId, botId), isNull(knoDocuments.replacesId)));
      if ((live?.total ?? 0) + 1 > KNOWLEDGE_LIMITS.documentsPerBot) throw new AddDocumentError("too_many_documents");
    }

    const [row] = await tx
      .insert(knoDocuments)
      .values({
        botId,
        clientId,
        name,
        nameKey,
        type: extracted.type,
        bytes,
        pages: extracted.pages,
        characters: extracted.text.length,
        text: extracted.text,
        pageStarts: extracted.pageStarts,
        warnings: extracted.warnings,
        replacesId: ready?.id ?? null,
        createdBy: scope.userId,
      })
      .returning(summaryColumns);
    if (!row) throw new Error("insert returned no row");
    await audit(
      actorOf(scope),
      subject(row.id, clientId),
      { action: ready ? "knowledge.replace_document" : "knowledge.add_document", fields: ["name", "type", "text"] },
      tx,
    );
    return row;
  });

  await queue(created.id);
  // Re-read: queueing may have failed the document.
  const [row] = await getDb().select(summaryColumns).from(knoDocuments).where(eq(knoDocuments.id, created.id));
  return toSummary(row ?? created, { replacing: false, stale: false });
}

/**
 * Sends the ingest job; if it cannot be queued the document fails at once, with its text kept, so it can be
 * retried. A queue that answers with no job (it dropped the send, or a job with the same key is still
 * there) is the same case: nobody would ingest the document.
 */
async function queue(documentId: string): Promise<void> {
  try {
    if ((await sendJob(ingestJob.name, { documentId }, { singletonKey: documentId })) !== null) return;
    console.error(`Knowledge ingest of ${documentId} was not queued: no job`);
  } catch (error) {
    console.error(`Knowledge ingest of ${documentId} could not be queued: ${safeErrorCode(error)}`);
  }
  await markFailed(getDb(), documentId, "ingest_not_queued");
}

/** The document, if the scope sees it; the same NotFoundError as for a missing one. */
async function visibleDocument(scope: Scope, documentId: string) {
  if (!isUuid(documentId)) throw new NotFoundError();
  const [doc] = await getDb()
    .select({ id: knoDocuments.id, botId: knoDocuments.botId, clientId: knoDocuments.clientId, status: knoDocuments.status })
    .from(knoDocuments)
    .where(and(eq(knoDocuments.id, documentId), scope.kind === "client" ? eq(knoDocuments.clientId, scope.clientId) : undefined));
  if (!doc) throw new NotFoundError();
  return doc;
}

async function retryDocumentCommand(scope: Scope, documentId: string): Promise<void> {
  const known = await visibleDocument(scope, documentId);
  const retried = await getDb().transaction(async (tx) => {
    await lockBot(tx, known.botId);
    // The document itself, or the new version that is replacing it: failed, or processing for so long that its job is lost.
    const [row] = await tx
      .update(knoDocuments)
      .set({ status: "processing", errorCode: null, ingestAttempts: 0, updatedAt: sql`now()` })
      .where(
        and(
          or(eq(knoDocuments.id, documentId), eq(knoDocuments.replacesId, documentId)),
          or(eq(knoDocuments.status, "failed"), and(eq(knoDocuments.status, "processing"), lt(knoDocuments.updatedAt, staleBefore))),
        ),
      )
      .returning({ id: knoDocuments.id });
    if (!row) throw new ConflictError("not_failed");
    await audit(actorOf(scope), subject(row.id, known.clientId), { action: "knowledge.retry_document", fields: ["status"] }, tx);
    return row.id;
  });
  await queue(retried);
}

async function deleteDocumentCommand(scope: Scope, documentId: string): Promise<void> {
  const known = await visibleDocument(scope, documentId);
  await getDb().transaction(async (tx) => {
    await lockBot(tx, known.botId);
    const deleted = await tx
      .delete(knoDocuments)
      .where(and(eq(knoDocuments.botId, known.botId), sql`(${knoDocuments.id} = ${documentId} or ${knoDocuments.replacesId} = ${documentId})`))
      .returning({ id: knoDocuments.id });
    if (!deleted.some((row) => row.id === documentId)) throw new NotFoundError();
    await audit(actorOf(scope), subject(documentId, known.clientId), { action: "knowledge.delete_document", fields: ["document"] }, tx);
  });
}

/*
 * The commands that touch a document's text are guarded: Drizzle's errors carry every parameter of the
 * query, the text and the name included, and the panel logs what it catches. Domain errors pass through;
 * anything else leaves as an error with a code only and no cause, like a failed job (platform/jobs).
 */

/** Pasted text becomes a document named by the user. */
export const addText = (scope: Scope, input: { botId: string; name: string; text: string }): Promise<DocumentSummary> =>
  guarded(() => addTextCommand(scope, input));

/** An uploaded file; the document is named after it. The bytes are read, never stored. */
export const addFile = (scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<DocumentSummary> =>
  guarded(() => addFileCommand(scope, input));

/** Tries a failed document again from its stored text: attempts back to zero and the job queued once more. */
export const retryDocument = (scope: Scope, documentId: string): Promise<void> => guarded(() => retryDocumentCommand(scope, documentId));

/** Deletes a document, its chunks and any new version of it that is still waiting (KNO-D5). */
export const deleteDocument = (scope: Scope, documentId: string): Promise<void> => guarded(() => deleteDocumentCommand(scope, documentId));

/** Turns the knowledge tool of a bot's agent on or off. Admin only (core.md §7). */
export async function setAgentEnabled(scope: AdminScope, botId: string, enabled: boolean): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(z.boolean(), enabled);
  const owner = await visibleBot(scope, botId);
  await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const [current] = await tx.select({ enabled: knoSettings.agentEnabled }).from(knoSettings).where(eq(knoSettings.botId, botId));
    if ((current?.enabled ?? true) === wanted) return;
    await tx
      .insert(knoSettings)
      .values({ botId, agentEnabled: wanted })
      .onConflictDoUpdate({ target: knoSettings.botId, set: { agentEnabled: wanted, updatedAt: sql`now()` } });
    await audit(actorOf(scope), { type: "bot", id: botId, clientId: owner.clientId }, { action: "knowledge.set_agent_enabled", fields: ["agentEnabled"] }, tx);
  });
}
