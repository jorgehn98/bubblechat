import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { appendAssistantMessage, appendVisitorMessage, openSession } from "@/cores/conversations";
import type { Db } from "@/platform/db";

import { anaAnalyses } from "../schema";
import type { AnalysisObject } from "./rules";

/** Helpers of the integration tests of this core: they only write what a test needs and read nothing of the core under test. */

export const tag = () => `id_${randomUUID().replaceAll("-", "")}`;

export async function newClient(db: Db): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`analytics-${id}`})`);
  return id;
}

/** A bot of the client; `zdr` is the setting the analysis passes on to the model call. */
export async function newBot(db: Db, clientId: string, zdr = false): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`insert into bot_bots (client_id, name, system_prompt, model, zdr) values (${clientId}, ${`bot-${randomUUID()}`}, 'prompt', 'openai/gpt-5.5', ${zdr}) returning id`,
  );
  return (row as { id: string }).id;
}

/** A conversation with these messages and a last message `minutesAgo` minutes old. */
export async function newConversation(
  db: Db,
  { clientId, botId, texts = ["Hola, ¿cuánto cuesta?", "Cuesta 10 euros."], minutesAgo = 60, appearanceId = "app_test" }: { clientId: string; botId: string; texts?: string[]; minutesAgo?: number; appearanceId?: string },
): Promise<string> {
  const { conversationId } = await openSession({ clientId, botId, appearanceId, language: "es" }, db);
  for (const [index, text] of texts.entries()) {
    if (index % 2 === 0) await appendVisitorMessage({ conversationId, text }, db);
    else await appendAssistantMessage({ conversationId, text, complete: true }, db);
  }
  await ageConversation(db, conversationId, minutesAgo);
  return conversationId;
}

export async function ageConversation(db: Db, conversationId: string, minutesAgo: number): Promise<void> {
  await db.execute(sql`update cnv_conversations set last_message_at = now() - make_interval(mins => ${minutesAgo}) where id = ${conversationId}`);
}

/** The conversations of other test files that would crowd this pass: the same database serves a whole run. */
export async function setAsideOldConversations(db: Db): Promise<void> {
  await db.execute(sql`update cnv_conversations set last_message_at = now() - interval '40 days' where last_message_at > now() - interval '8 days'`);
}

/** Many idle conversations of one bot at once (a visitor message and an answer each), the oldest first; for the tests of the pass. */
export async function bulkConversations(db: Db, { clientId, botId, count, minutesAgo }: { clientId: string; botId: string; count: number; minutesAgo: number }): Promise<void> {
  await db.execute(sql`
    with made as (
      insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
      select ${clientId}, ${botId}, 'app_bulk', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
        now() - interval '2 days', now() + interval '1 day', now() - make_interval(mins => ${minutesAgo}) - make_interval(secs => n)
      from generate_series(1, ${count}) n
      returning id)
    insert into cnv_messages (conversation_id, role, text) select id, role, 'mensaje' from made cross join (values ('user'), ('assistant')) as roles(role)`);
}

/** Makes a saved analysis older, as if it had been written `minutes` ago. */
export async function ageAnalysis(db: Db, conversationId: string, minutes: number): Promise<void> {
  await db.execute(sql`update ana_analyses set analyzed_at = now() - make_interval(mins => ${minutes}) where conversation_id = ${conversationId}`);
}

export const goodObject = (patch: Partial<AnalysisObject> = {}): AnalysisObject => ({
  summaryEs: "El visitante preguntó por el precio y quedó resuelto.",
  summaryEn: "The visitor asked about the price and it was resolved.",
  intent: "price",
  topics: ["precio"],
  sentiment: "positive",
  resolution: "resolved",
  unanswered: [],
  flag: null,
  ...patch,
});

/** An analysis row written straight to the table, for the tests of the reads. */
export async function seedAnalysis(
  db: Db,
  row: { conversationId?: string; clientId: string; botId: string; appearanceId?: string; analyzedAt?: Date; analyzedUntil?: Date } & Partial<AnalysisObject> & { status?: "done" | "failed"; runs?: number },
): Promise<string> {
  const conversationId = row.conversationId ?? randomUUID();
  const object = goodObject(row);
  const failed = row.status === "failed";
  await db.insert(anaAnalyses).values({
    conversationId,
    clientId: row.clientId,
    botId: row.botId,
    appearanceId: row.appearanceId ?? "app_test",
    analyzedUntil: row.analyzedUntil ?? new Date(),
    analyzedAt: row.analyzedAt ?? new Date(),
    runs: row.runs ?? 1,
    status: failed ? "failed" : "done",
    errorCode: failed ? "http_500" : null,
    summaryEs: failed ? null : object.summaryEs,
    summaryEn: failed ? null : object.summaryEn,
    intent: failed ? null : object.intent,
    topics: failed ? [] : object.topics,
    sentiment: failed ? null : object.sentiment,
    resolution: failed ? null : object.resolution,
    unanswered: failed ? [] : object.unanswered,
    flag: failed ? null : object.flag,
    model: "vendor/model",
  });
  return conversationId;
}

export async function analysisRow(db: Db, conversationId: string) {
  const [row] = await db.select().from(anaAnalyses).where(eq(anaAnalyses.conversationId, conversationId));
  return row;
}
