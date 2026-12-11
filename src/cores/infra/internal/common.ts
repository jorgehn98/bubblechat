import { eq, sql } from "drizzle-orm";

import { getClient } from "@/cores/clients";
import { decrypt } from "@/platform/crypto";
import { getDb, type Executor } from "@/platform/db";
import { isUuid, NotFoundError, type Scope } from "@/platform/domain";

import { infConnection, infProjectTokens, infProjects } from "../schema";

export const CONNECTION_ID = 1;
/** Where the token lives: a ciphertext copied to another row or field does not decrypt. */
export const TOKEN_AAD = `inf_connection:${CONNECTION_ID}:token`;

/** Where a project token lives: its project is part of the AAD, so it decrypts only in its own row. */
export const projectTokenAad = (projectId: string) => `inf_project_tokens:${projectId}:token`;

/** The subject of a project token in the change log and the events. */
export const projectTokenSubject = (projectId: string) => ({ type: "railway_project_token", id: projectId }) as const;

/**
 * Taken first by the transactions that store a workspace connection or a project token, so that the two modes never
 * coexist: without it, two that begin at once would each find the other's table empty (INF-D10).
 */
export const MODE_LOCK = 0x494e_464d; // "INFM"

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

export interface OpenProjectToken {
  projectId: string;
  /** Null when it cannot be decrypted (the secret key changed). */
  token: string | null;
  syncedThrough: string | null;
}

/** Every project token with its token decrypted, by project id. */
export async function openProjectTokens(): Promise<OpenProjectToken[]> {
  const rows = await getDb()
    .select({ projectId: infProjectTokens.projectId, tokenEnc: infProjectTokens.tokenEnc, syncedThrough: infProjectTokens.syncedThrough })
    .from(infProjectTokens)
    .orderBy(infProjectTokens.projectId);
  return rows.map((row) => {
    let token: string | null = null;
    try {
      token = decrypt(row.tokenEnc, projectTokenAad(row.projectId));
    } catch {
      // As openConnection: nothing more to say.
    }
    return { projectId: row.projectId, token, syncedThrough: row.syncedThrough };
  });
}

/**
 * Adds to a cached project the services it lacks, by id, with the id as their name: nothing is removed and no name is
 * changed. For a project a token could not read, whose services are only known from its usage (INF-D10). One statement,
 * so it locks only that project's row.
 */
export async function addServices(executor: Executor, projectId: string, serviceIds: readonly string[]): Promise<void> {
  const ids = [...new Set(serviceIds)].filter((id) => id !== "");
  if (ids.length === 0) return;
  const wanted = sql`array[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::text[]`;
  const missing = sql`select s from unnest(${wanted}) s where not exists (select 1 from jsonb_array_elements(${infProjects.services}) e where e->>'id' = s)`;
  await executor
    .update(infProjects)
    .set({
      services: sql`${infProjects.services} || (select jsonb_agg(jsonb_build_object('id', m.s, 'name', m.s, 'deleted', false) order by m.s) from (${missing}) m)`,
    })
    .where(sql`${infProjects.projectId} = ${projectId} and exists (${missing})`);
}
