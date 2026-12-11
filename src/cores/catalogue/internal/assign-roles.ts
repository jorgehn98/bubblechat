import { eq, sql } from "drizzle-orm";

import { getDb, safeErrorCode } from "@/platform/db";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { needsRoles, proposeRoles } from "./roles";
import { lockBot, readCatalogueRecord, rewriteRows } from "./store";
import { catCatalogues } from "../schema";

export const assignRolesJob = {
  name: "catalogue.assign-roles",
  // A bot busy with an import makes the run fail after waiting 5 s for its lock: it is retried a few minutes later,
  // and the catalogues done by then are not done again. Rewriting the rows of a large catalogue takes seconds.
  options: { retryLimit: 10, retryDelay: 120, retryBackoff: true, expireInSeconds: 3_600 },
} as const satisfies { name: string; options: JobOptions };

/**
 * Catalogues from before 1.0.6: columns, and none says whether it is listed. Columns that are not a list of objects
 * are left alone: they cannot be read anyway, and one of them must not stop the others.
 */
const pending = sql`jsonb_typeof(${catCatalogues.columns}) = 'array' and jsonb_array_length(${catCatalogues.columns}) > 0
  and not exists (select 1 from jsonb_array_elements(${catCatalogues.columns}) as c where jsonb_typeof(c) <> 'object' or c ? 'inList')`;

/**
 * Gives the catalogues from before 1.0.6 the roles and listed columns proposed from their column names, and every row
 * its price, category and searched text in the new order (CAT-D19), one catalogue at a time under its bot's lock. The
 * version does not rise: no value of a row changes, so an import prepared meanwhile is still the same diff. A job
 * channel: no scope, only a count back, which is also all it logs.
 */
export async function assignRoles(): Promise<{ assigned: number }> {
  const db = getDb();
  const bots = await db.select({ botId: catCatalogues.botId }).from(catCatalogues).where(pending);
  let assigned = 0;
  for (const { botId } of bots) {
    const done = await db.transaction(async (tx) => {
      await lockBot(tx, botId);
      const record = await readCatalogueRecord(tx, botId);
      if (!record || record.refKey === null || !needsRoles(record.columns)) return false;
      const columns = proposeRoles(record.columns, record.refKey);
      await tx.update(catCatalogues).set({ columns, updatedAt: sql`now()` }).where(eq(catCatalogues.botId, botId));
      await rewriteRows(tx, botId, columns, new Set());
      return true;
    });
    if (done) assigned++;
  }
  if (assigned > 0) console.warn(`Assigned column roles to ${assigned} catalogues`);
  return { assigned };
}

/** Queues `assignRoles` at startup when a catalogue still needs it. Never throws: a catalogue without roles still answers, only without filters. */
export async function ensureCatalogueRoles(): Promise<boolean> {
  try {
    const [row] = await getDb().select({ botId: catCatalogues.botId }).from(catCatalogues).where(pending).limit(1);
    if (!row) return false;
    await sendJob(assignRolesJob.name, {}, { singletonKey: "startup" });
    return true;
  } catch (error) {
    console.error(`Could not check the catalogue roles: ${safeErrorCode(error)}`);
    return false;
  }
}