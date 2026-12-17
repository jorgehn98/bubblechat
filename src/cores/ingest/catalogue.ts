import { importCsvForIngest, type IngestCatalogueInput, type IngestCatalogueResult } from "@/cores/catalogue";

import { IngestUnauthorizedError, sessionIsActive, type IngestSession } from "./session";

/**
 * Imports a catalogue CSV for the client of the session (ING-D6). The session comes from `beginIngest`; the
 * catalogue core checks the bot belongs to its client and applies the import with conservative options.
 */
export async function ingestCatalogue(session: IngestSession, input: IngestCatalogueInput): Promise<IngestCatalogueResult> {
  if (!(await sessionIsActive(session))) throw new IngestUnauthorizedError();
  return importCsvForIngest({ clientId: session.clientId, keyId: session.keyId }, input);
}
