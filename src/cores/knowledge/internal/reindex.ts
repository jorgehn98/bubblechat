import { count, sql, type SQL } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db";
import { isUuid, NotFoundError } from "@/platform/domain";
import { record } from "@/platform/events";

import { knoDocuments } from "../schema";
import { sendIngest } from "./ingest";
import { currentModelSql, lockBot, otherModelThan } from "./store";

// The reindex (KNO-D6, KNO-D12). No Scope: it is the operator's, run from the command line.

/** A new version of the document is waiting, processing or failed (any row that replaces it): the reindex skips it. */
const hasNewVersion = sql`exists (select 1 from kno_documents r where r.replaces_id = kno_documents.id)`;

/**
 * The documents whose stored vectors are not of their bot's embedding model (or of `model`, for an estimate before it
 * is saved), but not those already processing. Written out for the reason `replacingSql` is.
 */
function outdated(botId: string | undefined, model: SQL = currentModelSql) {
  // A malformed id would otherwise read as "nothing to do".
  if (botId !== undefined && !isUuid(botId)) throw new NotFoundError();
  return sql`
    kno_documents.status <> 'processing'
    and (
      ${otherModelThan(model)}
      or exists (select 1 from kno_chunks c where c.bot_id = kno_documents.bot_id and c.document_id = kno_documents.id and c.embedding_model <> ${model})
    )
    ${botId === undefined ? sql`` : sql`and kno_documents.bot_id = ${botId}`}`;
}

/**
 * What `requeueOutdatedEmbeddings` would take, and how many outdated documents it would skip, without writing; with `model`,
 * what it would take once that model is the bot's (the estimate the panel shows before a change, KNO-D6). The token estimate is a rough floor: four
 * characters per token over each document's stored text plus, per chunk, the name and the three line
 * breaks its embedding input starts with (the heading path and the overlap between chunks are left out).
 */
export async function countOutdatedEmbeddings(
  { botId, model }: { botId?: string; model?: string } = {},
  db: Db = getDb(),
): Promise<{ documents: number; chunks: number; estimatedTokens: number; skipped: number }> {
  const taken = sql`filter (where not ${hasNewVersion})`;
  const [row] = await db.execute<{ documents: number; chunks: number; tokens: number; skipped: number }>(sql`
    select count(*) ${taken}::int as documents,
      coalesce(sum(stored.chunks) ${taken}, 0)::int as chunks,
      coalesce(ceil(sum(kno_documents.characters + stored.chunks * (char_length(kno_documents.name) + 3)) ${taken} / 4), 0)::float8 as tokens,
      count(*) filter (where ${hasNewVersion})::int as skipped
    from kno_documents
    cross join lateral (
      select count(*) as chunks from kno_chunks c where c.bot_id = kno_documents.bot_id and c.document_id = kno_documents.id
    ) stored
    where ${outdated(botId, model === undefined ? undefined : sql`${model}`)}`);
  return { documents: row?.documents ?? 0, chunks: row?.chunks ?? 0, estimatedTokens: row?.tokens ?? 0, skipped: row?.skipped ?? 0 };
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
): Promise<{ documents: number; queued: number; skipped: number }> {
  const takeable = (id: string | undefined) => sql`${outdated(id)} and not ${hasNewVersion}`;
  const [left] = await db.select({ skipped: count() }).from(knoDocuments).where(sql`${outdated(botId)} and ${hasNewVersion}`);
  const skipped = left?.skipped ?? 0;
  const bots = await db.selectDistinct({ botId: knoDocuments.botId }).from(knoDocuments).where(takeable(botId));
  let documents = 0;
  let queued = 0;
  try {
    for (const bot of bots) {
      const marked = await db.transaction(async (tx) => {
        await lockBot(tx, bot.botId);
        return tx
          .update(knoDocuments)
          // chunk_count counts what answers: nothing, while processing.
          .set({ status: "processing", errorCode: null, ingestAttempts: 0, chunkCount: 0, updatedAt: sql`now()` })
          .where(takeable(bot.botId))
          .returning({ id: knoDocuments.id });
      });
      documents += marked.length;
      for (const { id } of marked) if (await sendIngest(id)) queued += 1;
    }
  } finally {
    // The trace of an operator's command, also of one that stopped half-way. Counts only.
    if (documents > 0) await record({ level: "info", code: "knowledge.reindex_queued", data: { documents, queued, skipped } }, db);
  }
  return { documents, queued, skipped };
}
