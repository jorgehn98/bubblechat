import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { record as recordAudit } from "@/platform/audit";
import { encrypt } from "@/platform/crypto";
import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, DomainError, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import { sendJob } from "@/platform/jobs";

import { CONNECTION_ID, connectionSubject, MODE_LOCK, openConnection, TOKEN_AAD } from "./internal/common";
import { addDays, dayOf } from "./internal/days";
import { railwayApi, RailwayError, type RailwayProject } from "./internal/railway";
import { infClientLinks, infConnection, infProjects, infProjectTokens } from "./schema";
import { syncJob } from "./sync";

export interface ConnectRailwayInput {
  /** A Railway workspace token: visible ASCII, 8 to 512 characters. */
  token: string;
  workspaceId: string;
}

const connectSchema = z.strictObject({
  token: z.string("invalid").trim().min(1, "required").regex(/^[\x21-\x7E]{8,512}$/, "invalid"),
  workspaceId: z.string("invalid").trim().min(1, "required").regex(/^[A-Za-z0-9_.-]{1,128}$/, "invalid"),
});

/** Replaces the cache of projects with a fresh and complete list (INF-D4). */
async function replaceProjects(tx: Executor, projects: readonly RailwayProject[]): Promise<void> {
  await tx.delete(infProjects);
  if (projects.length === 0) return;
  await tx.insert(infProjects).values(projects.map((project) => ({ projectId: project.id, name: project.name, services: project.services, deleted: project.deleted })));
}

/**
 * Connects Railway with a workspace token. The token is checked as it will be used: the list of the workspace's projects
 * and one day of usage (yesterday, UTC). If either fails the answer is `InvalidInputError` with `token` set to the
 * code of the failure (`graphql_unauthorized`, `http_401`, `timeout`...) and nothing is stored. If it works, the token
 * is stored encrypted, the cache of projects is filled and `infra.sync` is queued, which backfills the usage from the
 * first day of the previous month. Connecting again with the same workspace keeps the point the sync had reached; with
 * another (or with none stored), the sync starts over, unless a client is linked to a project the workspace does not have
 * (`workspaceId: workspace_has_links`, INF-D2). Refused while there are project tokens (`token: project_tokens_exist`,
 * INF-D10). The token is never read back. Admin only.
 */
export async function connectRailway(scope: Scope, input: ConnectRailwayInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(connectSchema, input);
  const api = railwayApi({ workspaceToken: wanted.token });
  let projects: RailwayProject[];
  try {
    projects = await api.projects(wanted.workspaceId);
    await api.usage(addDays(dayOf(new Date()), -1), { workspaceId: wanted.workspaceId });
  } catch (error) {
    if (!(error instanceof RailwayError)) throw error;
    throw new InvalidInputError({ token: error.code });
  }
  const tokenEnc = encrypt(wanted.token, TOKEN_AAD);
  await getDb().transaction(async (tx) => {
    // A workspace token and project tokens never coexist (INF-D10): the lock orders this with `addProjectToken`.
    await tx.execute(sql`select pg_advisory_xact_lock(${MODE_LOCK})`);
    if ((await tx.select({ projectId: infProjectTokens.projectId }).from(infProjectTokens).limit(1)).length > 0) throw new InvalidInputError({ token: "project_tokens_exist" });
    const [previous] = await tx.select({ workspaceId: infConnection.workspaceId }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
    // The same order as `linkClient` (the connection, then the projects by id), taken whether or not there is a connection
    // row to lock: without one, the project rows are what a `linkClient` in flight holds, so this waits for it and then
    // sees its links; and one that starts later finds the cache replaced.
    await tx.select({ projectId: infProjects.projectId }).from(infProjects).orderBy(infProjects.projectId).for("update");
    // Another workspace is another history, and the links are to the projects of the old one: they would price nothing.
    // So a connection that is new or to another workspace is refused while a link points to a project the workspace just
    // read does not have, even after a disconnect (which keeps the links). The admin unlinks first; the usage already
    // stored stays, linked to no one (INF-D2).
    if (!previous || previous.workspaceId !== wanted.workspaceId) {
      const known = new Set(projects.map((project) => project.id));
      const linked = await tx.selectDistinct({ projectId: infClientLinks.projectId }).from(infClientLinks);
      if (linked.some((link) => !known.has(link.projectId))) throw new InvalidInputError({ workspaceId: "workspace_has_links" });
    }
    await tx
      .insert(infConnection)
      .values({ id: CONNECTION_ID, tokenEnc, workspaceId: wanted.workspaceId, createdBy: scope.userId, updatedBy: scope.userId })
      .onConflictDoUpdate({
        target: infConnection.id,
        set: {
          tokenEnc,
          workspaceId: wanted.workspaceId,
          status: "ready",
          lastErrorCode: null,
          // Another workspace is another history.
          syncedFrom: sql`case when ${infConnection.workspaceId} = ${wanted.workspaceId} then ${infConnection.syncedFrom} else null end`,
          syncedThrough: sql`case when ${infConnection.workspaceId} = ${wanted.workspaceId} then ${infConnection.syncedThrough} else null end`,
          updatedBy: scope.userId,
          updatedAt: new Date(),
        },
      });
    await replaceProjects(tx, projects);
    await recordAudit(
      actorOf(scope),
      connectionSubject,
      { action: "infra.connect_railway", fields: previous && previous.workspaceId === wanted.workspaceId ? ["token"] : ["token", "workspaceId"] },
      tx,
    );
  });
  // The connection is made either way: if the queue is down, the hourly job does the backfill.
  try {
    await sendJob(syncJob.name);
  } catch (error) {
    console.error(`Could not queue ${syncJob.name} after connecting Railway: ${safeErrorCode(error)}`);
  }
}

/** Deletes the token and the connection. The usage and the prices already stored stay. A no-op if not connected. Admin only. */
export async function disconnectRailway(scope: Scope): Promise<void> {
  assertAdmin(scope);
  await getDb().transaction(async (tx) => {
    const deleted = await tx.delete(infConnection).where(eq(infConnection.id, CONNECTION_ID)).returning({ id: infConnection.id });
    if (deleted.length === 0) return;
    await recordAudit(actorOf(scope), connectionSubject, { action: "infra.disconnect_railway", fields: ["token"] }, tx);
  });
}

/**
 * Reads the workspace's projects and services again into the cache the admin chooses from. `ConflictError`
 * (`not_connected`) without a connection; a failed read is a `DomainError` with the code of the failure. Admin only.
 */
export async function refreshProjects(scope: Scope): Promise<void> {
  assertAdmin(scope);
  const connection = await openConnection();
  if (connection === undefined) throw new ConflictError("not_connected");
  if (connection.token === null) throw new DomainError("token_unreadable");
  let projects: RailwayProject[];
  try {
    projects = await railwayApi({ workspaceToken: connection.token }).projects(connection.workspaceId);
  } catch (error) {
    if (!(error instanceof RailwayError)) throw error;
    throw new DomainError(error.code);
  }
  await getDb().transaction(async (tx) => {
    // What was read belongs to the workspace it was read from: if the admin connected another one meanwhile, it is not this one's.
    const [current] = await tx.select({ workspaceId: infConnection.workspaceId }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
    if (current?.workspaceId !== connection.workspaceId) throw new ConflictError("connection_changed");
    await replaceProjects(tx, projects);
  });
}

/** Queues `infra.sync` now instead of waiting for the next hour. `ConflictError` (`not_connected`) without a connection or a project token. Admin only. */
export async function syncNow(scope: Scope): Promise<void> {
  assertAdmin(scope);
  const [connected] = await getDb().select({ id: infConnection.id }).from(infConnection).limit(1);
  const [token] = connected ? [connected] : await getDb().select({ id: infProjectTokens.projectId }).from(infProjectTokens).limit(1);
  if (token === undefined) throw new ConflictError("not_connected");
  await sendJob(syncJob.name);
}
