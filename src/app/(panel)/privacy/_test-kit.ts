// Shared by the integration tests of the privacy screens: a client with a bot, a lead and its conversation.
import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import { getDb } from "@/platform/db";

import { seedClient } from "../contacts/_test-kit";

export { admin, asClient, signedIn } from "../contacts/_test-kit";

/** A conversation of the client's bot with the given visitor message (its id may be given, to be a lead's). */
export async function conversation(seeded: { clientId: string; botId: string; appearanceId: string }, text: string, id: string = randomUUID()): Promise<string> {
  await getDb().execute(sql`
    insert into cnv_conversations (id, client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
    values (${id}, ${seeded.clientId}, ${seeded.botId}, ${seeded.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es', now() + interval '1 day', now())`);
  await getDb().execute(sql`insert into cnv_messages (conversation_id, role, text) values (${id}, 'user', ${text})`);
  return id;
}

/** A person: a lead with the email, its conversation, and another conversation that only mentions the email. */
export async function person(email: string) {
  const seeded = await seedClient(email);
  await conversation(seeded, `hola, soy ${email}`, seeded.conversationId);
  const mention = await conversation(seeded, `escribidme a ${email}`);
  return { ...seeded, mention };
}

export const post = (fields: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
};
