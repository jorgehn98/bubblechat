import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";

import { record as recordAudit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";

import { CONNECTION_ID, requireClient } from "./internal/common";
import { infClientLinks, infClientSources, infConnection, infProjects } from "./schema";

const clientSubject = (clientId: string) => ({ type: "infra_client", id: clientId, clientId });

export interface ClientSourceInput {
  clientId: string;
  kind: "railway" | "manual";
  /** `manual` only: a decimal text, at least 0, up to 2 decimals (`"49.90"`). Never a number. */
  manualAmount?: string;
  /** `manual` only. */
  manualCurrency?: "EUR" | "USD";
}

const sourceSchema = z.strictObject({
  clientId: z.string("invalid"),
  kind: z.enum(["railway", "manual"], "invalid"),
  manualAmount: z.string("invalid").regex(/^\d{1,10}(\.\d{1,2})?$/, "invalid").optional(),
  manualCurrency: z.enum(["EUR", "USD"], "invalid").optional(),
});

/** The text as the numeric(12,2) column returns it (`"7"` and `"07.5"` are `"7.00"` and `"7.50"`), so a repeated save compares equal. */
function twoDecimals(amount: string): string {
  const [whole = "0", decimals = ""] = amount.split(".");
  return `${whole.replace(/^0+(?=\d)/, "")}.${decimals.padEnd(2, "0")}`;
}

/**
 * Sets where a client's infrastructure cost comes from: `railway` (the projects linked with `linkClient`) or `manual`
 * (an amount a month in EUR or USD). A client without a source costs nothing. `manual` needs both its fields and
 * `railway` takes neither (`required` / `unexpected`). Switching to `manual` deletes the client's links, which would
 * count for nothing and still hold their projects (INF-D5). The audit names the fields, never the amount. Saving without a change writes nothing. Admin only.
 */
export async function setClientSource(scope: Scope, input: ClientSourceInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(sourceSchema, input);
  const errors: Record<string, string> = {};
  if (wanted.kind === "manual") {
    if (wanted.manualAmount === undefined) errors.manualAmount = "required";
    if (wanted.manualCurrency === undefined) errors.manualCurrency = "required";
  } else {
    if (wanted.manualAmount !== undefined) errors.manualAmount = "unexpected";
    if (wanted.manualCurrency !== undefined) errors.manualCurrency = "unexpected";
  }
  if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);
  await requireClient(scope, wanted.clientId);
  const next = { kind: wanted.kind, manualAmount: wanted.manualAmount === undefined ? null : twoDecimals(wanted.manualAmount), manualCurrency: wanted.manualCurrency ?? null };
  await getDb().transaction(async (tx) => {
    const [current] = await tx.select().from(infClientSources).where(eq(infClientSources.clientId, wanted.clientId)).for("update");
    const changed = (["kind", "manualAmount", "manualCurrency"] as const).filter((field) => current?.[field] !== next[field]);
    if (current && changed.length === 0) return;
    await tx
      .insert(infClientSources)
      .values({ clientId: wanted.clientId, ...next, updatedBy: scope.userId })
      .onConflictDoUpdate({ target: infClientSources.clientId, set: { ...next, updatedBy: scope.userId, updatedAt: new Date() } });
    const dropped = next.kind === "manual" ? await tx.delete(infClientLinks).where(eq(infClientLinks.clientId, wanted.clientId)).returning({ projectId: infClientLinks.projectId }) : [];
    const fields: string[] = current ? changed : ["kind", "manualAmount", "manualCurrency"];
    await recordAudit(actorOf(scope), clientSubject(wanted.clientId), { action: "infra.set_client_source", fields: dropped.length > 0 ? [...fields, "links"] : fields }, tx);
  });
}

export interface ClientLinksInput {
  clientId: string;
  /** A project (`serviceId` absent: all of it) or one of its services. Replaces what the client had. */
  links: Array<{ projectId: string; serviceId?: string }>;
}

const MAX_LINKS = 200;
const key = (link: { projectId: string; serviceId: string }) => JSON.stringify([link.projectId, link.serviceId]);
const id = z.string("invalid").regex(/^[A-Za-z0-9_.-]{1,128}$/, "invalid");
const linksSchema = z.strictObject({
  clientId: z.string("invalid"),
  links: z.array(z.strictObject({ projectId: id, serviceId: id.optional() }), "invalid").max(MAX_LINKS, "too_many"),
});

/**
 * Replaces the projects and services a client's Railway cost is made of. Nothing is billed twice: a service belongs to
 * one client, and a project linked whole excludes linking its services to anyone, itself included (so does the
 * reverse). A new link's project must be in the cache and its service in the list; one the client already has may be gone
 * from Railway, so its cost so far is not lost to add another. In one transaction that locks the cache rows
 * of the projects involved, so two links made at once are ordered and the second sees the first. The errors are on
 * `links.<i>.projectId` (`unknown_project`, `project_taken`, `duplicate`, `mixed`) and `links.<i>.serviceId`
 * (`unknown_service`, `service_taken`); the client's source must be `railway` (`source: not_railway`). Admin only.
 */
export async function linkClient(scope: Scope, input: ClientLinksInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(linksSchema, input);
  await requireClient(scope, wanted.clientId);
  const links = wanted.links.map((link) => ({ projectId: link.projectId, serviceId: link.serviceId ?? "" }));
  const errors: Record<string, string> = {};
  links.forEach((link, index) => {
    const field = `links.${index}.projectId`;
    const same = links.findIndex((other) => other.projectId === link.projectId && other.serviceId === link.serviceId);
    if (same !== index) errors[field] ??= "duplicate";
    // A project whole and one of its services in the same call would count that service twice.
    else if (links.some((other) => other.projectId === link.projectId && (other.serviceId === "") !== (link.serviceId === ""))) errors[field] ??= "mixed";
  });
  if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);

  await getDb().transaction(async (tx) => {
    // The connection row first, as `connectRailway` and `refreshProjects` take it before they replace the cache of projects:
    // the same order for all, so none waits for another in a circle and none reads a cache half replaced.
    await tx.select({ id: infConnection.id }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
    // Locked before the client's links are read, so two changes to them are ordered even with project tokens, where there is
    // no connection row; and `setClientSource` to `manual` waits for this command and then drops what it linked.
    const [source] = await tx.select({ kind: infClientSources.kind }).from(infClientSources).where(eq(infClientSources.clientId, wanted.clientId)).for("update");
    if (source?.kind !== "railway") throw new InvalidInputError({ source: "not_railway" });
    const current = await tx.select({ projectId: infClientLinks.projectId, serviceId: infClientLinks.serviceId }).from(infClientLinks).where(eq(infClientLinks.clientId, wanted.clientId));
    const before = new Set(current.map(key));
    const projectIds = [...new Set(links.map((link) => link.projectId))].toSorted();
    if (projectIds.length > 0) {
      // In id order, so two commands locking the same projects never wait for each other in a circle.
      const cached = await tx.select().from(infProjects).where(inArray(infProjects.projectId, projectIds)).orderBy(infProjects.projectId).for("update");
      const known = new Map(cached.map((project) => [project.projectId, new Set(project.services.map((service) => service.id))]));
      const others = await tx
        .select({ projectId: infClientLinks.projectId, serviceId: infClientLinks.serviceId })
        .from(infClientLinks)
        .where(and(inArray(infClientLinks.projectId, projectIds), ne(infClientLinks.clientId, wanted.clientId)));
      links.forEach((link, index) => {
        const services = known.get(link.projectId);
        const kept = before.has(key(link));
        if (!services && !kept) {
          errors[`links.${index}.projectId`] = "unknown_project";
          return;
        }
        const theirs = others.filter((other) => other.projectId === link.projectId);
        if (link.serviceId === "") {
          if (theirs.length > 0) errors[`links.${index}.projectId`] = "project_taken";
        } else if (!kept && !services?.has(link.serviceId)) {
          errors[`links.${index}.serviceId`] = "unknown_service";
        } else if (theirs.some((other) => other.serviceId === "")) {
          errors[`links.${index}.projectId`] = "project_taken";
        } else if (theirs.some((other) => other.serviceId === link.serviceId)) {
          errors[`links.${index}.serviceId`] = "service_taken";
        }
      });
      if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);
    }
    if (before.size === links.length && links.every((link) => before.has(key(link)))) return;
    await tx.delete(infClientLinks).where(eq(infClientLinks.clientId, wanted.clientId));
    if (links.length > 0) await tx.insert(infClientLinks).values(links.map((link) => ({ clientId: wanted.clientId, ...link })));
    await recordAudit(actorOf(scope), clientSubject(wanted.clientId), { action: "infra.link_client", fields: ["links"] }, tx);
  });
}
