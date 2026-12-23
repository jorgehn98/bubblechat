import { asc, eq, sql } from "drizzle-orm";

import { getDb, safeErrorCode } from "@/platform/db";
import { ConflictError } from "@/platform/domain";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { needsRoles, proposeRoles } from "./roles";
import { lockBot, readCatalogueRecord, refreshWords, rewriteRows } from "./store";
import { catCatalogues } from "../schema";

export const assignRolesJob = {
  // Not «catalogue.assign-roles», the queue of 1.0.6 to 1.1.0: while a deploy overlaps, the old process still works that
  // one, and would finish the job without reading the prices by today's rules.
  name: "catalogue.derive-rows",
  // A bot busy with an import is left for the retry, a few minutes later, and the catalogues done by then are not done
  // again. Rewriting the rows of a large catalogue takes seconds.
  options: { retryLimit: 10, retryDelay: 120, retryBackoff: true, expireInSeconds: 3_600 },
} as const satisfies { name: string; options: JobOptions };

/**
 * The catalogues whose rows' derived values or words may be wrong: from before 1.0.6 (columns, and none says whether
 * it is listed), written by an older release (before the update, or in a rollback), whose version moved without its price
 * version (1.1.1) or its words version (1.0.7); both start at 0. Columns that are not a list of objects are left alone:
 * they cannot be read anyway, and one of them must not stop the others.
 */
const pending = sql`jsonb_typeof(${catCatalogues.columns}) = 'array' and jsonb_array_length(${catCatalogues.columns}) > 0
  and not exists (select 1 from jsonb_array_elements(${catCatalogues.columns}) as c where jsonb_typeof(c) <> 'object')
  and (${catCatalogues.priceVersion} <> ${catCatalogues.version}
    or ${catCatalogues.wordsVersion} <> ${catCatalogues.version}
    or not exists (select 1 from jsonb_array_elements(${catCatalogues.columns}) as c where c ? 'inList'))`;

/**
 * Gives the catalogues from before 1.0.6 the roles and listed columns proposed from their column names, and derives
 * again every row's price, category and searched text of the catalogues that need it (CAT-D19), and the words of the
 * ones whose words are behind (CAT-D9), one catalogue at a time under its bot's lock, in the order of their bots. The version does not rise (confirmed by the owner, 2026-12-12): no
 * value of a row changes, so an import prepared meanwhile is still the same diff; the derived, price and words versions
 * catch up with it. A bot busy with an import (its lock not free within 5 s) is skipped, and the run fails at the end so
 * that the queue retries it. A job channel: no scope, only counts back, which is also all it logs.
 */
export async function assignRoles(): Promise<{ assigned: number; derived: number; words: number }> {
  const db = getDb();
  const bots = await db.select({ botId: catCatalogues.botId }).from(catCatalogues).where(pending).orderBy(asc(catCatalogues.botId));
  let assigned = 0;
  let derived = 0;
  let words = 0;
  let busy = 0;
  for (const { botId } of bots) {
    try {
      const done = await db.transaction(async (tx) => {
        await lockBot(tx, botId);
        const record = await readCatalogueRecord(tx, botId);
        if (!record || record.refKey === null) return null;
        const proposes = needsRoles(record.columns);
        const derives = proposes || record.priceVersion !== record.version;
        if (!derives && record.wordsVersion === record.version) return null;
        const columns = proposes ? proposeRoles(record.columns, record.refKey) : record.columns;
        if (derives) await rewriteRows(tx, botId, columns, new Set());
        // It does not raise the version, so it does not go through touchCatalogue: the words follow the rows here.
        await refreshWords(tx, botId);
        await tx
          .update(catCatalogues)
          .set({ columns, derivedVersion: record.version, priceVersion: record.version, wordsVersion: record.version, updatedAt: sql`now()` })
          .where(eq(catCatalogues.botId, botId));
        return proposes ? "assigned" : derives ? "derived" : "words";
      });
      if (done === "assigned") assigned++;
      else if (done === "derived") derived++;
      else if (done === "words") words++;
    } catch (error) {
      if (!(error instanceof ConflictError && error.code === "catalogue_busy")) throw error;
      busy++;
    }
  }
  if (assigned + derived + words > 0) console.warn(`Catalogue roles: ${assigned} assigned, ${derived} derived again, ${words} with their words made again`);
  if (busy > 0) throw new Error(`Catalogue roles: ${busy} catalogues busy, left for the retry`);
  return { assigned, derived, words };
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