import { eq } from "drizzle-orm";

import { getClient } from "@/cores/clients";
import { decrypt } from "@/platform/crypto";
import { getDb } from "@/platform/db";
import { isUuid, NotFoundError, type Scope } from "@/platform/domain";

import { infConnection } from "../schema";

export const CONNECTION_ID = 1;
/** Where the token lives: a ciphertext copied to another row or field does not decrypt. */
export const TOKEN_AAD = `inf_connection:${CONNECTION_ID}:token`;

/** The subject of the connection in the change log and the events. */
export const connectionSubject = { type: "railway_connection", id: String(CONNECTION_ID) } as const;

/** An existing client, or NotFoundError: a malformed id answers like an unknown one. */
export async function requireClient(scope: Scope, clientId: string): Promise<void> {
  if (!isUuid(clientId) || (await getClient(scope, clientId)) === null) throw new NotFoundError();
}

export interface OpenConnection {
  workspaceId: string;
  /** Null when it cannot be decrypted (the secret key changed). */
  token: string | null;
  syncedThrough: string | null;
}

/** The connection with its token decrypted, or undefined without one. */
export async function openConnection(): Promise<OpenConnection | undefined> {
  const [row] = await getDb().select().from(infConnection).where(eq(infConnection.id, CONNECTION_ID));
  if (!row) return undefined;
  let token: string | null = null;
  try {
    token = decrypt(row.tokenEnc, TOKEN_AAD);
  } catch {
    // A DecryptError says nothing more, and neither does this.
  }
  return { workspaceId: row.workspaceId, token, syncedThrough: row.syncedThrough };
}
