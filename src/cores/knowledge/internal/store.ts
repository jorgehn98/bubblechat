import { and, eq, sql } from "drizzle-orm";

import { ownerOf } from "@/cores/bots";
import { safeErrorCode, type Executor } from "@/platform/db";
import { DomainError, NotFoundError, type Scope } from "@/platform/domain";

import { knoDocuments } from "../schema";
import type { DocumentDetail, DocumentSummary, IngestErrorCode } from "./contract";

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

/** Commands on one bot's documents and chunks run one at a time (KNO-D5): the lock is held to the end of the transaction. */
export async function lockBot(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${botId}`}, 0))`);
}

/** Chunks of the bot's ready documents, not counting one that is about to be replaced. */
export async function readyChunks(tx: Executor, botId: string, except: string | null): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${knoDocuments.chunkCount}), 0)::int` })
    .from(knoDocuments)
    .where(and(eq(knoDocuments.botId, botId), eq(knoDocuments.status, "ready"), except === null ? undefined : sql`${knoDocuments.id} <> ${except}`));
  return row?.total ?? 0;
}

/** True for a ready document whose new version is processing: the derived status `replacing`. */
// Written out: Drizzle drops the table name from a column in a single-table query, and the subquery would read r.id.
export const replacingSql = sql<boolean>`exists (select 1 from kno_documents r where r.replaces_id = kno_documents.id and r.status = 'processing')`;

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
  stored: "processing" | "ready" | "failed";
  bytes: number | null;
  pages: number | null;
  characters: number;
  chunks: number;
  errorCode: string | null;
  replacesId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function toSummary({ stored, errorCode, ...row }: SummaryRow, replacing: boolean): DocumentSummary {
  return {
    ...row,
    status: stored === "ready" && replacing ? "replacing" : stored,
    errorCode: errorCode as IngestErrorCode | null,
  };
}

export type DetailRow = SummaryRow & {
  warnings: DocumentDetail["warnings"];
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  preview: string;
};
