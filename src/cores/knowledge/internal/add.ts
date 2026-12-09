import { and, count, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { record as audit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";
import { record as logEvent } from "@/platform/events";

import { knoChunks, knoDocuments, knoSettings } from "../schema";
import { chunkDocument } from "./chunk";
import { AddDocumentError, KNOWLEDGE_LIMITS, type AddedDocument } from "./contract";
import { extractFile, prepareText, type ExtractedDocument } from "./extract/extract";
import { ExtractionError } from "./extract/run";
import { markFailed, sendIngest } from "./ingest";
import { guarded, lockBot, readyChunks, staleBefore, visibleBot } from "./store";
import { nameKeyOf, sanitizeName } from "./text";
import { queueVacuum } from "./vacuum";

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

async function addTextCommand(scope: Scope, input: { botId: string; name: string; text: string }): Promise<AddedDocument> {
  const { botId, name, text } = parseInput(textInputSchema, input);
  const owner = await visibleBot(scope, botId);
  await assertRoom(botId, name);
  return create(scope, botId, owner.clientId, { name, bytes: null, extracted: prepareText(text) });
}

async function addFileCommand(scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<AddedDocument> {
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
): Promise<AddedDocument> {
  const nameKey = nameKeyOf(name);
  const chunks = chunkDocument(extracted.text, { pageStarts: extracted.pageStarts, markdown: extracted.type !== "pdf" }).length;

  const created = await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const same = await tx
      .select({ id: knoDocuments.id, embeddingModel: knoDocuments.embeddingModel })
      .from(knoDocuments)
      .where(and(eq(knoDocuments.botId, botId), eq(knoDocuments.nameKey, nameKey)));
    // The version that has been ready, if any: the one answering, or one a reindex sent back through the
    // ingest, which still holds its text and chunks (KNO-D5). Only it ever has an embedding model.
    const current = same.find((row) => row.embeddingModel !== null) ?? null;
    // The rest never was: a pending or failed replacement or first version, dropped for the new upload.
    const stale = same.filter((row) => row.id !== current?.id).map((row) => row.id);
    if (stale.length > 0) await tx.delete(knoDocuments).where(inArray(knoDocuments.id, stale));

    if ((await readyChunks(tx, botId, current?.id ?? null)) + chunks > KNOWLEDGE_LIMITS.chunksPerBot) throw new AddDocumentError("too_many_chunks");
    if (current === null) {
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
        replacesId: current?.id ?? null,
        createdBy: scope.userId,
      })
      .returning({ id: knoDocuments.id });
    if (!row) throw new Error("insert returned no row");
    await audit(
      actorOf(scope),
      subject(row.id, clientId),
      { action: current ? "knowledge.replace_document" : "knowledge.add_document", fields: ["name", "type", "text"] },
      tx,
    );
    return row;
  });

  // Queueing may fail the document at once (ingest_not_queued); the caller reads its state with getDocument.
  await queue(created.id);
  return { id: created.id };
}

/** Sends the ingest job; if it cannot be queued the document fails at once, with its text kept, so it can be retried. */
async function queue(documentId: string): Promise<void> {
  if (!(await sendIngest(documentId))) await markFailed(getDb(), documentId, "ingest_not_queued");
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
    const candidates = await tx
      .select({ id: knoDocuments.id })
      .from(knoDocuments)
      .where(
        and(
          or(eq(knoDocuments.id, documentId), eq(knoDocuments.replacesId, documentId)),
          or(eq(knoDocuments.status, "failed"), and(eq(knoDocuments.status, "processing"), lt(knoDocuments.updatedAt, staleBefore))),
        ),
      )
      .for("update");
    // Both can be, after a failed reindex: the new version goes first, since it is what will stay.
    const row = candidates.find((candidate) => candidate.id !== documentId.toLowerCase()) ?? candidates[0];
    if (!row) throw new ConflictError("not_failed");
    await tx
      .update(knoDocuments)
      .set({ status: "processing", errorCode: null, ingestAttempts: 0, updatedAt: sql`now()` })
      .where(eq(knoDocuments.id, row.id));
    await audit(actorOf(scope), subject(row.id, known.clientId), { action: "knowledge.retry_document", fields: ["status"] }, tx);
    return row.id;
  });
  await queue(retried);
}

async function deleteDocumentCommand(scope: Scope, documentId: string): Promise<void> {
  const known = await visibleDocument(scope, documentId);
  const deletedChunks = await getDb().transaction(async (tx) => {
    await lockBot(tx, known.botId);
    const mine = and(eq(knoDocuments.botId, known.botId), or(eq(knoDocuments.id, documentId), eq(knoDocuments.replacesId, documentId)));
    // The chunks first, to know whether there were any: the cascade would not say.
    const chunks = await tx
      .delete(knoChunks)
      .where(and(eq(knoChunks.botId, known.botId), inArray(knoChunks.documentId, tx.select({ id: knoDocuments.id }).from(knoDocuments).where(mine))));
    const deleted = await tx.delete(knoDocuments).where(mine).returning({ id: knoDocuments.id });
    if (!deleted.some((row) => row.id === known.id)) throw new NotFoundError();
    // The stored id, not the one received: an upper-case id must not leave an audit entry that matches no other.
    await audit(actorOf(scope), subject(known.id, known.clientId), { action: "knowledge.delete_document", fields: ["document"] }, tx);
    return chunks.count > 0;
  });
  if (deletedChunks) await queueVacuum();
}

/*
 * The commands that touch a document's text are guarded: Drizzle's errors carry every parameter of the
 * query, the text and the name included, and the panel logs what it catches. Domain errors pass through;
 * anything else leaves as an error with a code only and no cause, like a failed job (platform/jobs).
 */

/** Pasted text becomes a document named by the user. */
export const addText = (scope: Scope, input: { botId: string; name: string; text: string }): Promise<AddedDocument> =>
  guarded(() => addTextCommand(scope, input));

/** An uploaded file; the document is named after it. The bytes are read, never stored. */
export const addFile = (scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<AddedDocument> =>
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
