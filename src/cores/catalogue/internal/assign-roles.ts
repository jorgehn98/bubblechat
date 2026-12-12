import { asc, eq, sql } from "drizzle-orm";

import { getDb, safeErrorCode } from "@/platform/db";
import { ConflictError } from "@/platform/domain";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { needsRoles, proposeRoles } from "./roles";
import { lockBot, readCatalogueRecord, rewriteRows } from "./store";
import { catCatalogues } from "../schema";

export const assignRolesJob = {
  name: "catalogue.assign-roles",
  // A bot busy with an import is left for the retry, a few minutes later, and the catalogues done by then are not done
  // again. Rewriting the rows of a large catalogue takes seconds.
  options: { retryLimit: 10, retryDelay: 120, retryBackoff: true, expireInSeconds: 3_600 },
} as const satisfies { name: string; options: JobOptions };

/**
 * The catalogues whose rows' derived values may be wrong: from before 1.0.6 (columns, and none says whether it is
 * listed), or written by an older release since a 1.0.6 write (a rollback and a roll forward), whose version moved
 * without its derived version. Columns that are not a list of objects are left alone: they cannot be read anyway,
 * and one of them must not stop the others.
 */
const pending = sql`jsonb_typeof(${catCatalogues.columns}) = 'array' and jsonb_array_length(${catCatalogues.columns}) > 0
  and not exists (select 1 from jsonb_array_elements(${catCatalogues.columns}) as c where jsonb_typeof(c) <> 'object')
  and (${catCatalogues.derivedVersion} <> ${catCatalogues.version}
    or not exists (select 1 from jsonb_array_elements(${catCatalogues.columns}) as c where c ? 'inList'))`;

/**
 * Gives the catalogues from before 1.0.6 the roles and listed columns proposed from their column names, and derives
 * again every row's price, category and searched text of the catalogues that need it (CAT-D19), one catalogue at a time
 * under its bot's lock, in the order of their bots. The version does not rise (confirmed by the owner, 2026-12-12): no
 * value of a row changes, so an import prepared meanwhile is still the same diff; the derived version catches up with
 * it. A bot busy with an import (its lock not free within 5 s) is skipped, and the run fails at the end so that the
 * queue retries it. A job channel: no scope, only counts back, which is also all it logs.
 */
export async function assignRoles(): Promise<{ assigned: number; derived: number }> {
  const db = getDb();
  const bots = await db.select({ botId: catCatalogues.botId }).from(catCatalogues).where(pending).orderBy(asc(catCatalogues.botId));
  let assigned = 0;
  let derived = 0;
  let busy = 0;
  for (const { botId } of bots) {
    try {
      const done = await db.transaction(async (tx) => {
        await lockBot(tx, botId);
        const record = await readCatalogueRecord(tx, botId);
        if (!record || record.refKey === null) return null;
        const proposes = needsRoles(record.columns);
        if (!proposes && record.derivedVersion === record.version) return null;
        const columns = proposes ? proposeRoles(record.columns, record.refKey) : record.columns;
        await rewriteRows(tx, botId, columns, new Set());
        await tx.update(catCatalogues).set({ columns, derivedVersion: record.version, updatedAt: sql`now()` }).where(eq(catCatalogues.botId, botId));
        return proposes ? "assigned" : "derived";
      });
      if (done === "assigned") assigned++;
      else if (done === "derived") derived++;
    } catch (error) {
      if (!(error instanceof ConflictError && error.code === "catalogue_busy")) throw error;
      busy++;
    }
  }
  if (assigned + derived > 0) console.warn(`Catalogue roles: ${assigned} assigned, ${derived} derived again`);
  if (busy > 0) throw new Error(`Catalogue roles: ${busy} catalogues busy, left for the retry`);
  return { assigned, derived };
}

/** Queues `assignRoles` at startup when a catalogue needs it. Never throws: such a catalogue still answers, only without filters or with stale ones. */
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