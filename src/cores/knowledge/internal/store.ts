import { sql, type SQL } from "drizzle-orm";

import { ownerOf } from "@/cores/bots";
import { safeErrorCode, type Executor } from "@/platform/db";
import { DomainError, NotFoundError, type Scope } from "@/platform/domain";

import { knoDocuments } from "../schema";
import type { DocumentDetail, DocumentSummary, ExtractionErrorCode, IngestErrorCode } from "./contract";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, PROCESSING_STALE_SECONDS } from "./limits";

/**
 * Runs a command and lets only domain errors out as they are. Anything else (a driver error carries the
 * query's parameters, which may be a document's text) becomes an error with a code and no cause.
 */
export async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    // No cause on purpose: it would carry the parameters again.
    // oxlint-disable-next-line eslint/preserve-caught-error
    throw new Error(`Knowledge command failed: ${safeErrorCode(error)}`);
  }
}

/** The owner of a bot the scope may see; a bot it cannot see is the same NotFoundError as one that does not exist. */
export async function visibleBot(scope: Scope, botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) throw new NotFoundError();
  return owner;
}

/** The owner of a bot for a client credential: another client's bot is the same NotFoundError as a missing one. */
export async function visibleBotOf(clientId: string, botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner || owner.clientId !== clientId) throw new NotFoundError();
  return owner;
}

/**
 * Commands on one bot's documents and chunks run one at a time (KNO-D5): the lock is held to the end of the
 * transaction. The key ignores case, as a uuid does.
 */
export async function lockBot(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${botId.toLowerCase()}`}, 0))`);
}

/**
 * Whether the bot has chunks for search to read, which is what decides whether its knowledge can answer at all: the
 * text branch reads every chunk of the bot, `model` narrows it to what the vector branch reads (KNO-D1). Chunks, not
 * ready documents: a document being reindexed or replaced keeps its old chunks, and answers by them, while it is
 * processing (KNO-D5, KNO-D12), and a first version has none until it is ready.
 */
export async function hasChunks(db: Executor, botId: string, model?: string): Promise<boolean> {
  return [...(await db.execute(chunkExistsSql(botId, model)))].length > 0;
}

/** The statement of `hasChunks`, exported so a test can EXPLAIN it: both forms are answered from an index of kno_chunks. */
export const chunkExistsSql = (botId: string, model?: string) =>
  sql`select 1 from kno_chunks where bot_id = ${botId} ${model === undefined ? sql`` : sql`and embedding_model = ${model}`} limit 1`;

/** True for a document whose new version is queued or processing. */
// Written out: Drizzle drops the table name from a column in a single-table query, and the subquery would read r.id.
export const replacingSql = sql<boolean>`exists (select 1 from kno_documents r where r.replaces_id = kno_documents.id and r.status in ('queued', 'processing'))`;

/** The embedding model of the document's bot: its setting, or the default (KNO-D6). Written out for the reason `replacingSql` is. */
export const currentModelSql = sql<string>`coalesce((select s.embedding_model from kno_settings s where s.bot_id = kno_documents.bot_id), ${EMBEDDING_MODEL})`;

/** True for a ready document whose vectors are not of `model` (by default its bot's current one) or of the instance's size. */
export const otherModelThan = (model: SQL) => sql<boolean>`coalesce(
  kno_documents.status = 'ready' and (kno_documents.embedding_model <> ${model} or kno_documents.embedding_dimensions <> ${EMBEDDING_DIMENSIONS}),
  false
)`;

/** True for a ready document whose vectors are of another embedding model or size than its bot's current one: search does not read them (KNO-D12). */
export const otherModelSql = otherModelThan(currentModelSql);

/** Before this instant, a document that is still `processing` is stale. */
export const staleBefore = sql`now() - make_interval(secs => ${PROCESSING_STALE_SECONDS})`;

/** True for a document, or one whose new version, that has been processing for longer than PROCESSING_STALE_SECONDS. */
export const staleSql = sql<boolean>`(
  (kno_documents.status = 'processing' and kno_documents.updated_at < ${staleBefore})
  or exists (select 1 from kno_documents r where r.replaces_id = kno_documents.id and r.status = 'processing' and r.updated_at < ${staleBefore})
)`;

export const summaryColumns = {
  id: knoDocuments.id,
  botId: knoDocuments.botId,
  name: knoDocuments.name,
  type: knoDocuments.type,
  stored: knoDocuments.status,
  bytes: knoDocuments.bytes,
  pages: knoDocuments.pages,
  characters: knoDocuments.characters,
  chunks: knoDocuments.chunkCount,
  errorCode: knoDocuments.errorCode,
  replacesId: knoDocuments.replacesId,
  createdAt: knoDocuments.createdAt,
  updatedAt: knoDocuments.updatedAt,
};

type SummaryRow = {
  id: string;
  botId: string;
  name: string;
  type: DocumentSummary["type"];
  stored: "queued" | "processing" | "ready" | "failed";
  bytes: number | null;
  pages: number | null;
  characters: number;
  chunks: number;
  errorCode: string | null;
  replacesId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** What a row does not say by itself: whether a new version of it is processing, whether a job was lost and whether its vectors are of another model. */
export interface Derived {
  replacing: boolean;
  stale: boolean;
  otherModel: boolean;
}

export function toSummary({ stored, errorCode, ...row }: SummaryRow, { replacing, stale, otherModel }: Derived): DocumentSummary {
  // With a new version on its way, a ready document is `replacing`; one that no longer answers (a reindex
  // that is still running or failed) is just `processing`.
  const status = replacing ? (stored === "ready" ? "replacing" : "processing") : stored;
  return {
    ...row,
    stale,
    // A document being replaced is told apart by its new version, which is what will answer.
    outdated: otherModel && status === "ready",
    status,
    errorCode: status === "failed" ? (errorCode as IngestErrorCode | ExtractionErrorCode | null) : null,
  };
}

export type DetailRow = SummaryRow & {
  warnings: DocumentDetail["warnings"];
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  preview: string;
};
