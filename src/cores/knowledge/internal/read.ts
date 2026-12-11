import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Page } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage } from "@/platform/db/cursor";
import { isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { knoChunks, knoDocuments, knoSettings } from "../schema";
import type { DocumentDetail, DocumentSummary, KnowledgeOverview, ListDocumentsInput } from "./contract";
import { KNOWLEDGE_LIMITS } from "./limits";
import { hasChunks, otherModelSql, replacingSql, staleSql, summaryColumns, toSummary, visibleBot } from "./store";

const listSchema = z.strictObject({
  botId: z.string().max(128),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

/** What the list shows: a queued or processing replacement is hidden behind the document it will replace; a failed one is not. */
const listed = sql`not (${knoDocuments.replacesId} is not null and ${knoDocuments.status} in ('queued', 'processing'))`;

/**
 * The documents of one bot, newest first. A bot the scope cannot see is an empty page, the same as one
 * without documents.
 */
export async function listDocuments(scope: Scope, input: ListDocumentsInput): Promise<Page<DocumentSummary>> {
  const { botId, cursor, limit } = parseInput(listSchema, input);
  const empty = { items: [], nextCursor: null, total: 0 };
  if (!isUuid(botId)) return empty;
  try {
    await visibleBot(scope, botId);
  } catch (error) {
    if (error instanceof NotFoundError) return empty;
    throw error;
  }
  const filter = and(eq(knoDocuments.botId, botId), listed);
  // A cursor of a client user names its client, so another one cannot replay it.
  const scopeKey = scope.kind === "client" ? scope.clientId : undefined;
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ ...summaryColumns, replacing: replacingSql, stale: staleSql, otherModel: otherModelSql, cursorAt: cursorAt(knoDocuments.createdAt) })
      .from(knoDocuments)
      .where(and(filter, afterCursor(knoDocuments.createdAt, knoDocuments.id, cursor, scopeKey, isUuid)))
      .orderBy(desc(knoDocuments.createdAt), desc(knoDocuments.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(knoDocuments).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ replacing, stale, otherModel, cursorAt: _cursor, ...row }) => toSummary(row, { replacing, stale, otherModel }),
    scopeKey,
  );
}

/**
 * One document with its warnings and a preview of its text; null for a malformed, unknown or invisible
 * id. `createdBy` is always null for now: the access core offers no lookup of a user's name by id, and
 * the name is not copied here (KNO-D9).
 */
export async function getDocument(scope: Scope, documentId: string): Promise<DocumentDetail | null> {
  if (!isUuid(documentId)) return null;
  const [row] = await getDb()
    .select({
      ...summaryColumns,
      replacing: replacingSql,
      stale: staleSql,
      otherModel: otherModelSql,
      warnings: knoDocuments.warnings,
      embeddingModel: knoDocuments.embeddingModel,
      embeddingDimensions: knoDocuments.embeddingDimensions,
      preview: sql<string>`left(${knoDocuments.text}, ${KNOWLEDGE_LIMITS.previewChars})`,
    })
    .from(knoDocuments)
    .where(and(eq(knoDocuments.id, documentId), scope.kind === "client" ? eq(knoDocuments.clientId, scope.clientId) : undefined));
  if (!row) return null;
  const { replacing, stale, otherModel, warnings, embeddingModel, embeddingDimensions, preview, ...summary } = row;
  return {
    ...toSummary(summary, { replacing, stale, otherModel }),
    warnings: warnings as DocumentDetail["warnings"],
    embeddingModel,
    embeddingDimensions,
    createdBy: null,
    preview,
  };
}

/** Totals for the top of the knowledge screen; null when the scope cannot see the bot. */
export async function getOverview(scope: Scope, botId: string): Promise<KnowledgeOverview | null> {
  try {
    await visibleBot(scope, botId);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  const db = getDb();
  const [[totals], [settings], [stored]] = await Promise.all([
    db
      .select({
        documents: sql<number>`count(*) filter (where ${listed})::int`,
        // As listed: a failed reindex with a new version on its way shows as processing.
        failed: sql<number>`count(*) filter (where ${knoDocuments.status} = 'failed' and not ${replacingSql})::int`,
        outdated: sql<number>`count(*) filter (where ${otherModelSql} and not ${replacingSql})::int`,
      })
      .from(knoDocuments)
      .where(eq(knoDocuments.botId, botId)),
    db.select({ enabled: knoSettings.agentEnabled }).from(knoSettings).where(eq(knoSettings.botId, botId)),
    // The chunks search reads, as `hasChunks`: a document being reindexed or replaced still counts its old ones.
    db.select({ chunks: count() }).from(knoChunks).where(eq(knoChunks.botId, botId)),
  ]);
  const agentEnabled = settings?.enabled ?? true;
  const chunks = stored?.chunks ?? 0;
  return {
    botId,
    agentEnabled,
    // What the agent is told (agentStatus): the screen does not say "waiting" while the bot answers.
    inUse: agentEnabled && chunks > 0,
    documents: totals?.documents ?? 0,
    chunks,
    failed: totals?.failed ?? 0,
    outdated: totals?.outdated ?? 0,
  };
}

/**
 * For the agent: whether to offer the knowledge tool. On by default, and only while the bot has chunks search reads
 * (`hasChunks`): a reindex sends every document of the bot back to `processing`, and its old chunks still answer to
 * their words meanwhile (KNO-D12), while a document that has never been ready has nothing to find.
 */
export async function agentStatus(botId: string): Promise<{ enabled: boolean; inUse: boolean }> {
  if (!isUuid(botId)) return { enabled: false, inUse: false };
  const db = getDb();
  const [[settings], searchable] = await Promise.all([
    db.select({ enabled: knoSettings.agentEnabled }).from(knoSettings).where(eq(knoSettings.botId, botId)),
    hasChunks(db, botId),
  ]);
  const enabled = settings?.enabled ?? true;
  return { enabled, inUse: enabled && searchable };
}
