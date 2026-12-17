// The operator's automations load documents and update catalogues here with a client's key (ING-D1). Key
// management is admin only; `beginIngest` takes the key instead of a scope.
export { createIngestKey, ingestKeyStatus, regenerateIngestKey, revokeIngestKey, type IngestKey } from "./keys";
export { ingestCatalogue } from "./catalogue";
export { ingestDocument, type IngestDocumentInput } from "./documents";
export { beginIngest, IngestUnauthorizedError, type BeginIngestResult, type IngestSession } from "./session";
