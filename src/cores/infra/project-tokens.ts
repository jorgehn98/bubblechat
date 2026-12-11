import { and, eq, notInArray, sql } from "drizzle-orm";
import { z } from "zod";

import { record as recordAudit } from "@/platform/audit";
import { encrypt } from "@/platform/crypto";
import { getDb, safeErrorCode } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import { sendJob } from "@/platform/jobs";

import { addServices, MODE_LOCK, projectTokenAad, projectTokenSubject } from "./internal/common";
import { addDays, dayOf } from "./internal/days";
import { railwayApi, RailwayError, type RailwayProject } from "./internal/railway";
import { infClientLinks, infConnection, infProjects, infProjectTokens } from "./schema";
import { syncJob } from "./sync";

const tokenSchema = z.string("invalid").trim().min(1, "required").regex(/^[\x21-\x7E]{8,512}$/, "invalid");
const projectIdSchema = z.string("invalid").regex(/^[A-Za-z0-9_.-]{1,128}$/, "invalid");

export interface AddProjectTokenInput {
  /** A Railway project token: visible ASCII, 8 to 512 characters. Its project is the one it belongs to. */
  token: string;
}

export interface ReplaceProjectTokenInput {
  projectId: string;
  /** A new token of that same project. */
  token: string;
}

/**
 * Checks a project token as it will be used: its project and environment, one day of its project's usage (yesterday,
 * UTC) and the project with its services, which a project token may read. Defensively, if that read is refused with
 * exactly `Not Authorized`, the project is cached with its id for a name and the services of that day's usage (INF-D10).
 * The environment's name is only for the admin's screen: if Railway does not give it, for whatever reason, it is null and
 * the token is checked all the same (INF-D11).
 */
async function check(token: string): Promise<{ environmentId: string; environmentName: string | null; project: RailwayProject; read: boolean }> {
  const api = railwayApi({ projectToken: token });
  try {
    const { projectId, environmentId } = await api.projectToken();
    const usage = await api.usage(addDays(dayOf(new Date()), -1), { projectId });
    const environmentName = await api.environment(environmentId).then(
      (environment) => (environment.id === environmentId && environment.name.trim() !== "" ? environment.name : null),
      (error: unknown) => {
        if (error instanceof RailwayError) return null;
        throw error;
      },
    );
    try {
      return { environmentId, environmentName, project: await api.project(projectId), read: true };
    } catch (error) {
      if (!(error instanceof RailwayError) || error.code !== "graphql_unauthorized") throw error;
      const services = [...new Set(usage.rows.filter((row) => row.projectId === projectId && row.serviceId !== "").map((row) => row.serviceId))].toSorted();
      return {
        environmentId,
        environmentName,
        project: { id: projectId, name: projectId, deleted: false, services: services.map((id) => ({ id, name: id, deleted: false })) },
        read: false,
      };
    }
  } catch (error) {
    if (!(error instanceof RailwayError)) throw error;
    throw new InvalidInputError({ token: error.code });
  }
}

async function store(scope: Scope, token: string, replacing: string | null): Promise<void> {
  const { environmentId, environmentName, project, read } = await check(token);
  // A token of another project in place of this one would add that project and leave this one as it was.
  if (replacing !== null && project.id !== replacing) throw new InvalidInputError({ token: "other_project" });
  const tokenEnc = encrypt(token, projectTokenAad(project.id));
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${MODE_LOCK})`);
    if ((await tx.select({ id: infConnection.id }).from(infConnection).limit(1)).length > 0) throw new InvalidInputError({ token: "workspace_connected" });
    // The cache rows in id order, as `linkClient` and `connectRailway` lock them: none waits for another in a circle.
    await tx.select({ projectId: infProjects.projectId }).from(infProjects).orderBy(infProjects.projectId).for("update");
    const [previous] = await tx.select({ environmentId: infProjectTokens.environmentId }).from(infProjectTokens).where(eq(infProjectTokens.projectId, project.id)).for("update");
    if (replacing !== null && !previous) throw new NotFoundError();
    await tx
      .insert(infProjectTokens)
      .values({ projectId: project.id, environmentId, environmentName, tokenEnc, createdBy: scope.userId, updatedBy: scope.userId })
      // Another token of the same project keeps where its sync stands: it is the same history.
      .onConflictDoUpdate({
        target: infProjectTokens.projectId,
        set: { environmentId, environmentName, tokenEnc, status: "ready", lastErrorCode: null, updatedBy: scope.userId, updatedAt: new Date() },
      });
    const cached = { name: project.name, services: project.services, deleted: project.deleted, refreshedAt: new Date() };
    const insert = tx.insert(infProjects).values({ projectId: project.id, ...cached });
    if (read) await insert.onConflictDoUpdate({ target: infProjects.projectId, set: cached });
    else {
      // What could not be read adds to what was known and replaces nothing: a name read before stays, and so does every
      // service, the ones of this day's usage joining them.
      await insert.onConflictDoNothing();
      await addServices(tx, project.id, project.services.map((service) => service.id));
    }
    // A disconnected workspace leaves its projects cached: the ones without a token and without a link go, so that only
    // what is synced is offered to link. The linked ones stay, as after a disconnect.
    const kept = tx.select({ projectId: infProjectTokens.projectId }).from(infProjectTokens);
    const linked = tx.select({ projectId: infClientLinks.projectId }).from(infClientLinks);
    await tx.delete(infProjects).where(and(notInArray(infProjects.projectId, kept), notInArray(infProjects.projectId, linked)));
    const fields = previous && previous.environmentId !== environmentId ? ["token", "environmentId"] : ["token"];
    await recordAudit(actorOf(scope), projectTokenSubject(project.id), { action: previous ? "infra.replace_project_token" : "infra.add_project_token", fields }, tx);
  });
  // The token is stored either way: if the queue is down, the hourly job does the backfill.
  try {
    await sendJob(syncJob.name);
  } catch (error) {
    console.error(`Could not queue ${syncJob.name} after adding a Railway project token: ${safeErrorCode(error)}`);
  }
}

/**
 * Adds a Railway project token, the alternative to a workspace token: it reads the usage of its own project only.
 * Checked as it will be used (`check`); a failure is `InvalidInputError` with `token` set to its code and nothing is
 * stored. A token of a project that already has one replaces it, keeping where the sync stands. Refused while a workspace
 * is connected (`token: workspace_connected`). Caches the project for linking and queues `infra.sync`. Admin only.
 */
export async function addProjectToken(scope: Scope, input: AddProjectTokenInput): Promise<void> {
  assertAdmin(scope);
  const { token } = parseInput(z.strictObject({ token: tokenSchema }), input);
  await store(scope, token, null);
}

/**
 * Replaces the token of a project that has one, keeping where its sync stands. The new token must be of that project
 * (`token: other_project`); `NotFoundError` if the project has no token. Otherwise as `addProjectToken`. Admin only.
 */
export async function replaceProjectToken(scope: Scope, input: ReplaceProjectTokenInput): Promise<void> {
  assertAdmin(scope);
  const { projectId, token } = parseInput(z.strictObject({ projectId: projectIdSchema, token: tokenSchema }), input);
  await store(scope, token, projectId);
}

/**
 * Deletes a project's token and its cached project. Refused while a client is linked to the project
 * (`projectId: project_linked`): the admin unlinks first. The usage already stored stays. A no-op without a token. Admin only.
 */
export async function removeProjectToken(scope: Scope, input: { projectId: string }): Promise<void> {
  assertAdmin(scope);
  const { projectId } = parseInput(z.strictObject({ projectId: projectIdSchema }), input);
  await getDb().transaction(async (tx) => {
    // The cache row first, as `linkClient` locks it before it reads the links: a link made at once is seen here, or it
    // finds the project gone.
    await tx.select({ projectId: infProjects.projectId }).from(infProjects).where(eq(infProjects.projectId, projectId)).for("update");
    if ((await tx.select({ clientId: infClientLinks.clientId }).from(infClientLinks).where(eq(infClientLinks.projectId, projectId)).limit(1)).length > 0) {
      throw new InvalidInputError({ projectId: "project_linked" });
    }
    const deleted = await tx.delete(infProjectTokens).where(eq(infProjectTokens.projectId, projectId)).returning({ projectId: infProjectTokens.projectId });
    if (deleted.length === 0) return;
    await tx.delete(infProjects).where(eq(infProjects.projectId, projectId));
    await recordAudit(actorOf(scope), projectTokenSubject(projectId), { action: "infra.remove_project_token", fields: ["token"] }, tx);
  });
}
