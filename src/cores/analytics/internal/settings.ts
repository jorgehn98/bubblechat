import { eq, sql } from "drizzle-orm";

import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, parseInput, type Scope } from "@/platform/domain";

import { anaSettings } from "../schema";
import { guarded } from "./errors";
import { ANALYTICS_LIMITS, settingsPatchSchema, type AnalyticsSettingsPatch } from "./rules";

const SUBJECT = { type: "analytics.settings", id: "1" } as const;
const ROW = eq(anaSettings.id, 1);

export interface AnalyticsSettings {
  /** The OpenRouter model id, or null while the analysis is off. */
  model: string | null;
  idleMinutes: number;
  /** The OpenRouter provider slug the analysis pins, or null to let OpenRouter choose (ANA-D8). */
  provider: string | null;
  /** With a provider: only that one, rather than that one first. Always false without one. */
  providerOnly: boolean;
}

const DEFAULTS: AnalyticsSettings = { model: null, idleMinutes: ANALYTICS_LIMITS.idleDefaultMinutes, provider: null, providerOnly: false };

const COLUMNS = { model: anaSettings.model, idleMinutes: anaSettings.idleMinutes, provider: anaSettings.provider, providerOnly: anaSettings.providerOnly };

/** What the job reads: no scope, because a job has none. */
export async function readSettings(): Promise<AnalyticsSettings> {
  const [row] = await guarded(() => getDb().select(COLUMNS).from(anaSettings).where(ROW));
  return row ?? DEFAULTS;
}

/** The settings, for the admin. */
export async function analyticsSettings(scope: Scope): Promise<AnalyticsSettings> {
  assertAdmin(scope);
  return readSettings();
}

export interface AnalyticsStatus {
  /** False while no model is set: nothing is analysed. */
  enabled: boolean;
  idleMinutes: number;
}

/**
 * Whether the analysis runs and after how many idle minutes, for the admin and for a client user: a panel needs
 * it to tell "off" from "not analysed yet". Instance-wide, so no scope sees more than another, and no model id (ANA-D10).
 */
export async function analyticsStatus(_scope: Scope): Promise<AnalyticsStatus> {
  const { model, idleMinutes } = await readSettings();
  return { enabled: model !== null, idleMinutes };
}

/**
 * Sets the model the analysis uses (an OpenRouter id, checked with `models.isModelSlug`; `null` turns the analysis
 * off), the minutes a conversation must be idle (10 to 240) and the provider it pins (`models.providerSlugField`, preferred
 * or alone; `null` lets OpenRouter choose and also clears «only»). A field left out stays. Admin only. The change is
 * audited with the names of the fields that changed, never their values; a call that changes nothing writes no audit entry.
 */
export async function setAnalyticsSettings(scope: Scope, patch: AnalyticsSettingsPatch): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(settingsPatchSchema, patch);
  await guarded(() =>
    getDb().transaction(async (tx) => {
      await tx.insert(anaSettings).values({ id: 1, updatedBy: scope.userId }).onConflictDoNothing();
      const [current] = await tx.select(COLUMNS).from(anaSettings).where(ROW).for("update");
      if (!current) throw new Error("ana_settings row missing after insert");
      const provider = wanted.provider === undefined ? current.provider : wanted.provider;
      // Without a provider there is nothing to allow alone: clearing it clears «only» too.
      const providerOnly = provider === null ? false : (wanted.providerOnly ?? current.providerOnly);
      const changed = {
        ...(wanted.model !== undefined && wanted.model !== current.model ? { model: wanted.model } : {}),
        ...(wanted.idleMinutes !== undefined && wanted.idleMinutes !== current.idleMinutes ? { idleMinutes: wanted.idleMinutes } : {}),
        ...(provider !== current.provider ? { provider } : {}),
        ...(providerOnly !== current.providerOnly ? { providerOnly } : {}),
      };
      const fields = Object.keys(changed);
      if (fields.length === 0) return;
      await tx
        .update(anaSettings)
        .set({ ...changed, updatedBy: scope.userId, updatedAt: sql`now()` })
        .where(ROW);
      await record(actorOf(scope), SUBJECT, { action: "analytics.set_settings", fields }, tx);
    }),
  );
}
