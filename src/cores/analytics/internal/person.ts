import { inArray } from "drizzle-orm";

import { getDb } from "@/platform/db";
import { parseInput, uuidListSchema } from "@/platform/domain";

import { anaAnalyses } from "../schema";
import { guarded } from "./errors";

/** Most conversations one call names: the same bound as the person channels of `conversations` and `models`. */
const MAX_IDS = 200;
const idsSchema = uuidListSchema(MAX_IDS);

/**
 * Deletes the analyses of these conversations, failed runs included (ANA-D5). `privacy` calls it before it deletes
 * the conversations of a person or one conversation from the panel, so it takes ids and no scope. Idempotent: ids
 * with no analysis do nothing. Returns how many it deleted. A database failure is an `AnalyticsStoreError`, which
 * carries only its code, so `privacy` stops and the user can try again.
 */
export async function forgetConversations(conversationIds: readonly string[]): Promise<number> {
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return 0;
  const removed = await guarded(() => getDb().delete(anaAnalyses).where(inArray(anaAnalyses.conversationId, ids)).returning({ id: anaAnalyses.conversationId }));
  return removed.length;
}

/** Everything stored of one conversation's analysis, for a person's access request. */
export interface AnalysisExport {
  conversationId: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  analyzedUntil: Date;
  analyzedAt: Date;
  runs: number;
  status: "done" | "failed";
  errorCode: string | null;
  summaryEs: string | null;
  summaryEn: string | null;
  intent: string | null;
  topics: string[];
  sentiment: string | null;
  resolution: string | null;
  unanswered: string[];
  flag: string | null;
  model: string;
}

/** The analyses of these conversations, everything the row holds, oldest conversation first by id. For `privacy`'s export; no scope. */
export async function exportConversations(conversationIds: readonly string[]): Promise<AnalysisExport[]> {
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return [];
  return guarded(() => getDb().select().from(anaAnalyses).where(inArray(anaAnalyses.conversationId, ids)).orderBy(anaAnalyses.conversationId));
}
