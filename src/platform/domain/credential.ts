/**
 * A client's API credential as the core sees it: the client it belongs to and the id of the key row
 * that authenticated it. It is deliberately not a `Scope`: no panel user exists, and nothing may treat
 * it as a session. Only the ingest core issues one, from `beginIngest`.
 */
export interface ClientCredential {
  clientId: string;
  keyId: string;
}
