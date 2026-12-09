import { randomUUID } from "node:crypto";

import { createBot } from "@/cores/bots";
import { addText, getDocument, listDocuments, type DocumentDetail, type DocumentSummary } from "@/cores/knowledge";
import type { Scope } from "@/platform/domain";

import { seedBot } from "./catalogue/_seed.int";

export { seedBot };

/** A second bot for a client that already has one. */
export async function seedSecondBot(admin: Scope, clientId: string, name: string): Promise<string> {
  return (await createBot(admin, { clientId, name, systemPrompt: "p", model: "openai/gpt-5.5" })).id;
}

/** A client user of the client. */
export const clientUser = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

/** A document waiting for its ingest job, added through the core and read back (the command returns only its id). */
export async function addDocument(scope: Scope, botId: string, name = "Returns", text = "Returns are accepted within thirty days of delivery."): Promise<DocumentDetail> {
  const { id } = await addText(scope, { botId, name, text });
  return (await getDocument(scope, id)) as DocumentDetail;
}

/** Every document of a bot, for asserting that something was or was not stored. */
export async function documentsOf(admin: Scope, botId: string): Promise<DocumentSummary[]> {
  return (await listDocuments(admin, { botId, limit: 100 })).items;
}
