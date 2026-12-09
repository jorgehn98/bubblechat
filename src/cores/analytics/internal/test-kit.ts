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
  row: { conversationId?: string; clientId: string; botId: string; appearanceId?: string; analyzedAt?: Date } & Partial<AnalysisObject> & { status?: "done" | "failed"; runs?: number },
): Promise<string> {
  const conversationId = row.conversationId ?? randomUUID();
  const object = goodObject(row);
  const failed = row.status === "failed";
  await db.insert(anaAnalyses).values({
    conversationId,
    clientId: row.clientId,
    botId: row.botId,
    appearanceId: row.appearanceId ?? "app_test",
    analyzedUntil: new Date(),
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
