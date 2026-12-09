import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import { getDb } from "@/platform/db";

/** An analysis of this moment with these unanswered questions, written to the table; returns its conversation's id. */
export async function seedUnanswered({ clientId, botId }: { clientId: string; botId: string }, questions: string[]): Promise<string> {
  const conversationId = randomUUID();
  // One parameter per question: a bound JavaScript array is not a Postgres array here.
  const unanswered = sql.join(questions.map((question) => sql`${question}`), sql`, `);
  await getDb().execute(sql`
    insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, analyzed_at, status, summary_es, summary_en, intent, sentiment, resolution, unanswered, model)
    values (${conversationId}, ${clientId}, ${botId}, 'app_test', now(), now(), 'done', 'Resumen.', 'Summary.', 'other', 'neutral', 'unresolved', array[${unanswered}]::text[], 'vendor/model')`);
  return conversationId;
}
