import { sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db";
import { isUuid, NotFoundError } from "@/platform/domain";

import { knoDocuments } from "../schema";
import { sendIngest } from "./ingest";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./limits";
import { lockBot } from "./store";

// The reindex (KNO-D6, KNO-D12). No Scope: it is the operator's, run from the command line.

/**
 * The documents whose stored vectors are not of the current embedding model, and that a reindex may take:
 * not one already processing, nor one with a new version waiting (any row that replaces it). Written out
 * for the reason `replacingSql` is.
 */
function outdated(botId: string | undefined) {
  // A malformed id would otherwise read as "nothing to do".
  if (botId !== undefined && !isUuid(botId)) throw new NotFoundError();
  return sql`
    kno_documents.status <> 'processing'
    and (
      (kno_documents.status = 'ready' and (kno_documents.embedding_model <> ${EMBEDDING_MODEL} or kno_documents.embedding_dimensions <> ${EMBEDDING_DIMENSIONS}))
      or exists (select 1 from kno_chunks c where c.bot_id = kno_documents.bot_id and c.document_id = kno_documents.id and c.embedding_model <> ${EMBEDDING_MODEL})
    )
    and not exists (select 1 from kno_documents r where r.replaces_id = kno_documents.id)
    ${botId === undefined ? sql`` : sql`and kno_documents.bot_id = ${botId}`}`;
}

/**
 * What `requeueOutdatedEmbeddings` would take, without writing. The token estimate is a rough floor: four
 * characters per token over each document's stored text plus, per chunk, the name and the three line
 * breaks its embedding input starts with (the heading path and the overlap between chunks are left out).
 */
export async function countOutdatedEmbeddings(
  { botId }: { botId?: string } = {},
  db: Db = getDb(),
): Promise<{ documents: number; chunks: number; estimatedTokens: number }> {
  const [row] = await db.execute<{ documents: number; chunks: number; tokens: number }>(sql`
    select count(*)::int as documents,
      coalesce(sum(stored.chunks), 0)::int as chunks,
      coalesce(ceil(sum(kno_documents.characters + stored.chunks * (char_length(kno_documents.name) + 3)) / 4), 0)::float8 as tokens
    from kno_documents
    cross join lateral (
      select count(*) as chunks from kno_chunks c where c.bot_id = kno_documents.bot_id and c.document_id = kno_documents.id
    ) stored
    where ${outdated(botId)}`);
  return { documents: row?.documents ?? 0, chunks: row?.chunks ?? 0, estimatedTokens: row?.tokens ?? 0 };
}

/**
 * Sends the outdated documents through the ingest job again, from their stored text. Bot by bot, under the
 * bot's lock, so a second run finds them `processing` and takes none; the jobs are sent after each commit.
 * Their old chunks stay until the new ones replace them (they are of another model, so nothing reads them).
 * A document whose job could not be queued stays `processing` and the sweep takes it (KNO-D11).
 */
export async function requeueOutdatedEmbeddings(
  { botId }: { botId?: string } = {},
  db: Db = getDb(),
): Promise<{ documents: number; queued: number }> {
  const bots = await db.selectDistinct({ botId: knoDocuments.botId }).from(knoDocuments).where(outdated(botId));
  let documents = 0;
  let queued = 0;
  for (const bot of bots) {
    const marked = await db.transaction(async (tx) => {
      await lockBot(tx, bot.botId);
      return tx
        .update(knoDocuments)
        // chunk_count counts what answers: nothing, while processing.
        .set({ status: "processing", errorCode: null, ingestAttempts: 0, chunkCount: 0, updatedAt: sql`now()` })
        .where(outdated(bot.botId))
        .returning({ id: knoDocuments.id });
    });
    documents += marked.length;
    for (const { id } of marked) if (await sendIngest(id)) queued += 1;
  }
  return { documents, queued };
}
