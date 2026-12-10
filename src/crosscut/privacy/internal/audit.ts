import { actorOf, type AdminScope } from "@/platform/domain";
import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";

/** One person-subject an export or an erasure touches, with the client it belongs to. */
export interface AuditedSubject {
  type: "lead" | "conversation";
  id: string;
  clientId: string;
}

/**
 * Records one entry per subject, all in one transaction and over one connection, which the driver
 * pipelines: a request over 200 conversations is one round of writes, not 200. Entries carry the action,
 * the subject's id and its client, nothing of what was read or deleted (PRV-D4). A failed write throws, so
 * nothing is exported or erased without its trail.
 */
export async function auditSubjects(scope: AdminScope, action: "privacy.export" | "privacy.erase", subjects: readonly AuditedSubject[]): Promise<void> {
  if (subjects.length === 0) return;
  await getDb().transaction(async (tx) => {
    await Promise.all(subjects.map((subject) => record(actorOf(scope), subject, { action }, tx)));
  });
}
