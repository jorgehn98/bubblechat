import { and, count, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { record as audit, type AuditActor } from "@/platform/audit";
import { getDb } from "@/platform/db";
import {
  actorOf,
  assertAdmin,
  ConflictError,
  InvalidInputError,
  isUuid,
  NotFoundError,
  parseInput,
  type AdminScope,
  type ClientCredential,
  type Scope,
} from "@/platform/domain";

import { knoChunks, knoDocuments, knoSettings, knoUploads } from "../schema";
import { AddDocumentError, KNOWLEDGE_LIMITS, type AddedDocument } from "./contract";
import { sendExtract } from "./extraction";
import { extractFile, prepareText, screenFile, type ExtractedDocument } from "./extract/extract";
import { markFailed, queueIngest } from "./ingest";
import { QUEUED_PER_USER } from "./limits";
import { guarded, lockBot, staleBefore, visibleBot, visibleBotOf } from "./store";
import { nameKeyOf, sanitizeName } from "./text";
import { queueVacuum } from "./vacuum";

const nameSchema = z
  .string()
  // A bound on what is cleaned, not on the name: the name's own limit is checked once it is clean.
  .max(KNOWLEDGE_LIMITS.nameChars * 5, "too_long")
  .transform(sanitizeName)
  .pipe(z.string().trim().min(1, "required").max(KNOWLEDGE_LIMITS.nameChars, "too_long"));

const textInputSchema = z.strictObject({ botId: z.string().max(128), name: nameSchema, text: z.string() });
const filePayloadSchema = z.strictObject({ name: z.string().max(1_000), bytes: z.instanceof(Uint8Array) });
const fileInputSchema = z.strictObject({ botId: z.string().max(128), file: filePayloadSchema });
// The file name's length is checked after cleaning, by nameSchema, and reported under the file field (KNO-D15).
const ingestFilePayloadSchema = z.strictObject({ name: z.string(), bytes: z.instanceof(Uint8Array) });
const ingestFileInputSchema = z.strictObject({ botId: z.string().max(128), name: nameSchema.optional(), file: ingestFilePayloadSchema });

const subject = (id: string, clientId: string) => ({ type: "knowledge_document", id, clientId });

/** Who adds a document: a panel user or an ingest key. The author id is the queue bucket and created_by/_key. */
type Author =
  | { kind: "user"; id: string; actor: AuditActor }
  | { kind: "key"; id: string; actor: AuditActor };

const authorOfScope = (scope: Scope): Author => ({ kind: "user", id: scope.userId, actor: actorOf(scope) });
const authorOfCredential = (credential: ClientCredential): Author => ({
  kind: "key",
  id: credential.keyId,
  actor: { type: "system", id: credential.keyId },
});

async function addTextCommand(scope: Scope, input: { botId: string; name: string; text: string }): Promise<AddedDocument> {
  const { botId, name, text } = parseInput(textInputSchema, input);
  const owner = await visibleBot(scope, botId);
  return create(authorOfScope(scope), botId, owner.clientId, { name, bytes: null, extracted: prepareText(text) });
}

async function addFileCommand(scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<AddedDocument> {
  const { botId, file } = parseInput(fileInputSchema, input);
  // Only the last segment: browsers differ on whether the name carries a path.
  const name = parseInput(nameSchema, file.name.split(/[\\/]/).pop() ?? "");
  const owner = await visibleBot(scope, botId);
  return addFileWith(authorOfScope(scope), botId, owner.clientId, name, name, file.bytes);
}

async function addTextForIngestCommand(credential: ClientCredential, input: { botId: string; name: string; text: string }): Promise<AddedDocument> {
  const { botId, name, text } = parseInput(textInputSchema, input);
  const owner = await visibleBotOf(credential.clientId, botId);
  return create(authorOfCredential(credential), botId, owner.clientId, { name, bytes: null, extracted: prepareText(text) });
}

async function addFileForIngestCommand(
  credential: ClientCredential,
  input: { botId: string; name?: string; file: { name: string; bytes: Uint8Array } },
): Promise<AddedDocument> {
  const { botId, name, file } = parseInput(ingestFileInputSchema, input);
  // The type and extraction come from the file's own name; the document name may be overridden.
  let fileName: string;
  try {
    fileName = parseInput(nameSchema, file.name.split(/[\\/]/).pop() ?? "");
  } catch (error) {
    if (error instanceof InvalidInputError) {
      const code = error.fields.input ?? Object.values(error.fields)[0] ?? "invalid";
      throw new InvalidInputError({ file: code });
    }
    throw error;
  }
  const owner = await visibleBotOf(credential.clientId, botId);
  return addFileWith(authorOfCredential(credential), botId, owner.clientId, name ?? fileName, fileName, file.bytes);
}

async function addFileWith(
  author: Author,
  botId: string,
  clientId: string,
  documentName: string,
  typeFileName: string,
  bytes: Uint8Array,
): Promise<AddedDocument> {
  const type = screenFile(typeFileName, bytes);
  if (type === "pdf" || type === "docx") {
    return create(author, botId, clientId, {
      name: documentName,
      bytes: bytes.length,
      extracted: { type, text: "", pages: null, pageStarts: null, warnings: [] },
      upload: bytes,
    });
  }
  return create(author, botId, clientId, { name: documentName, bytes: bytes.length, extracted: await extractFile(typeFileName, bytes) });
}

async function create(
  author: Author,
  botId: string,
  clientId: string,
  { name, bytes, extracted, upload }: { name: string; bytes: number | null; extracted: ExtractedDocument; upload?: Uint8Array },
): Promise<AddedDocument> {
  const nameKey = nameKeyOf(name);

  const created = await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const same = await tx
      .select({ id: knoDocuments.id, embeddingModel: knoDocuments.embeddingModel })
      .from(knoDocuments)
      .where(and(eq(knoDocuments.botId, botId), eq(knoDocuments.nameKey, nameKey)));
    // The version that has been ready, if any: the one answering, or one a reindex sent back through the
    // ingest, which still holds its text and chunks (KNO-D5). Only it ever has an embedding model.
    const current = same.find((row) => row.embeddingModel !== null) ?? null;
    // The rest never was: a queued, pending or failed replacement or first version, dropped for the new upload.
    const stale = same.filter((row) => row.id !== current?.id).map((row) => row.id);
    if (stale.length > 0) await tx.delete(knoDocuments).where(inArray(knoDocuments.id, stale));

    if (upload) {
      // Reading it takes a turn among the extractions of the instance (KNO-D2): the file is kept until then, so one
      // account or key may have only so many waiting; the instance as a whole has no ceiling. Counted and inserted
      // under a lock of that author, so two uploads at once cannot both pass (the replaced versions are already gone).
      const bucket = author.kind === "key" ? `kno_queued:ingest:${author.id}` : `kno_queued:${author.id}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bucket}, 0))`);
      const [line] = await tx
        .select({ waiting: count() })
        .from(knoDocuments)
        .where(
          and(
            eq(knoDocuments.status, "queued"),
            author.kind === "key" ? eq(knoDocuments.createdByKey, author.id) : eq(knoDocuments.createdBy, author.id),
          ),
        );
      if ((line?.waiting ?? 0) >= QUEUED_PER_USER) throw new AddDocumentError("too_many_queued");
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
        status: upload ? "queued" : "processing",
        replacesId: current?.id ?? null,
        createdBy: author.kind === "user" ? author.id : null,
        createdByKey: author.kind === "key" ? author.id : null,
      })
      .returning({ id: knoDocuments.id });
    if (!row) throw new Error("insert returned no row");
    if (upload) await tx.insert(knoUploads).values({ documentId: row.id, bytes: upload });
    await audit(
      author.actor,
      subject(row.id, clientId),
      { action: current ? "knowledge.replace_document" : "knowledge.add_document", fields: ["name", "type", "text"] },
      tx,
    );
    return row;
  });

  // Queueing may fail the document at once (ingest_not_queued, which drops the file of a queued one); the caller reads
  // its state with getDocument. A file has no text to retry from: the user uploads it again.
  if (!upload) await queueIngest(created.id);
  else if (!(await sendExtract(created.id))) await markFailed(getDb(), created.id, "ingest_not_queued");
  return { id: created.id };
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
    // One that failed to be read has no text to ingest again: only a new upload fixes it.
    const candidates = await tx
      .select({ id: knoDocuments.id })
      .from(knoDocuments)
      .where(
        and(
          or(eq(knoDocuments.id, documentId), eq(knoDocuments.replacesId, documentId)),
          gt(knoDocuments.characters, 0),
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
  await queueIngest(retried);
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

/**
 * An uploaded file; the document is named after it. A TXT or MD is read at once. A PDF or DOCX is stored as a
 * `queued` document with its bytes, and the `knowledge.extract` job reads it when its turn comes and drops the bytes (KNO-D2, KNO-D4).
 */
export const addFile = (scope: Scope, input: { botId: string; file: { name: string; bytes: Uint8Array } }): Promise<AddedDocument> =>
  guarded(() => addFileCommand(scope, input));

/** Adds pasted text for an ingest key (KNO-D15); the author is the key, never a panel user. */
export const addTextForIngest = (credential: ClientCredential, input: { botId: string; name: string; text: string }): Promise<AddedDocument> =>
  guarded(() => addTextForIngestCommand(credential, input));

/** Adds a file for an ingest key (KNO-D15); `name` overrides the document name, the type comes from the file name. */
export const addFileForIngest = (
  credential: ClientCredential,
  input: { botId: string; name?: string; file: { name: string; bytes: Uint8Array } },
): Promise<AddedDocument> => guarded(() => addFileForIngestCommand(credential, input));

/** Tries a failed document again from its stored text: attempts back to zero and the job queued once more. */
export const retryDocument = (scope: Scope, documentId: string): Promise<void> => guarded(() => retryDocumentCommand(scope, documentId));

/** Deletes a document, its chunks and any new version of it that is still waiting (KNO-D5). */
export const deleteDocument = (scope: Scope, documentId: string): Promise<void> => guarded(() => deleteDocumentCommand(scope, documentId));

/** Turns the knowledge tool of a bot's agent on or off. Admin only. */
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
