import { addFileForIngest, addTextForIngest, type AddedDocument } from "@/cores/knowledge";

import { IngestUnauthorizedError, sessionIsActive, type IngestSession } from "./session";

/** What an authenticated ingest request may add to a bot's knowledge. */
export type IngestDocumentInput =
  | { botId: string; name?: string; file: { name: string; bytes: Uint8Array } }
  | { botId: string; name: string; text: string };

/**
 * Adds or replaces a knowledge document for the client of the session (ING-D5). The session comes from
 * `beginIngest`; the knowledge core checks the bot belongs to its client and applies the panel's rules.
 */
export async function ingestDocument(session: IngestSession, input: IngestDocumentInput): Promise<AddedDocument> {
  if (!(await sessionIsActive(session))) throw new IngestUnauthorizedError();
  const credential = { clientId: session.clientId, keyId: session.keyId };
  if ("file" in input) return addFileForIngest(credential, input);
  return addTextForIngest(credential, input);
}
