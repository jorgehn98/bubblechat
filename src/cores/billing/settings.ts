import { desc, eq, sql } from "drizzle-orm";

import { clientStatus } from "@/cores/clients";
import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import type { Currency } from "@/platform/money";

import {
  clientPricingSchema,
  DEFAULT_SETTINGS,
  instanceBillingPatchSchema,
  type ClientPricingInput,
  type InstanceBillingPatch,
} from "./internal/rules";
import { bilClientPricing, bilFxRates, bilSettings } from "./schema";

const SETTINGS_SUBJECT = { type: "billing.settings", id: "1" } as const;
const ROW = eq(bilSettings.id, 1);

/** The instance's billing settings as stored: every amount is decimal text with 2 decimals. */
export interface StoredSettings {
  currency: Currency;
  /** OpenRouter's purchase commission, percent. */
  openrouterFeePct: string;
  defaultMonthlyFee: string;
  defaultMarginPct: string;
  taxes: "excluded" | "included";
}

export interface InstanceBilling extends StoredSettings {
  /** The latest ECB rate stored, USD per 1 EUR; null before the first fetch. */
  lastFx: { day: string; usdPerEur: string } | null;
  /** Null while the admin never changed a setting (every value is a default). */
  updatedAt: Date | null;
}

const settingsColumns = {
  currency: bilSettings.currency,
  openrouterFeePct: bilSettings.openrouterFeePct,
  defaultMonthlyFee: bilSettings.defaultMonthlyFee,
  defaultMarginPct: bilSettings.defaultMarginPct,
  taxes: bilSettings.taxes,
};

/** The settings, or the defaults while the row does not exist yet (like `instance`). */
export async function loadSettings(db: Executor = getDb()): Promise<StoredSettings & { updatedAt: Date | null }> {
  const [row] = await db.select({ ...settingsColumns, updatedAt: bilSettings.updatedAt }).from(bilSettings).where(ROW);
  return row ?? { ...DEFAULT_SETTINGS, updatedAt: null };
}

/** Locks the settings row for a command, creating it with every default if it does not exist yet. */
async function lockRow(tx: Executor): Promise<StoredSettings> {
  await tx.insert(bilSettings).values({ id: 1 }).onConflictDoNothing();
  const [row] = await tx.select(settingsColumns).from(bilSettings).where(ROW).for("update");
  if (!row) throw new Error("bil_settings row missing after insert");
  return row;
}

export async function instanceBilling(scope: Scope): Promise<InstanceBilling> {
  assertAdmin(scope);
  const db = getDb();
  const [settings, [fx]] = await Promise.all([
    loadSettings(db),
    db.select({ day: bilFxRates.day, usdPerEur: bilFxRates.usdPerEur }).from(bilFxRates).orderBy(desc(bilFxRates.day)).limit(1),
  ]);
  return { ...settings, lastFx: fx ?? null };
}

/**
 * Changes the given settings. Changing the currency converts nothing: amounts already stored (fees, closed
 * months) keep their number and their own currency, and the open month is computed in the new one (BIL-D3).
 * Audited with the names of the fields that changed, never their values.
 */
export async function setInstanceBilling(scope: Scope, patch: InstanceBillingPatch): Promise<void> {
  assertAdmin(scope);
  const values = parseInput(instanceBillingPatchSchema, patch);
  const differs = (current: StoredSettings) =>
    (Object.keys(values) as (keyof typeof values)[]).filter((field) => values[field] !== undefined && values[field] !== current[field]);
  // A patch that changes nothing, against the stored values or the defaults, creates no row.
  if (differs(await loadSettings()).length === 0) return;
  await getDb().transaction(async (tx) => {
    const changed = differs(await lockRow(tx));
    if (changed.length === 0) return;
    await tx
      .update(bilSettings)
      .set({ ...Object.fromEntries(changed.map((field) => [field, values[field]])), updatedBy: scope.userId, updatedAt: sql`now()` })
      .where(ROW);
    await record(actorOf(scope), SETTINGS_SUBJECT, { action: "billing.settings_update", fields: changed }, tx);
  });
}

export interface ClientPricing {
  /** What is stored for the client; null means "the instance default". */
  monthlyFee: string | null;
  marginPct: string | null;
  /** What applies: the stored value or the instance default. */
  effectiveMonthlyFee: string;
  effectiveMarginPct: string;
  /** Null while the client has no own pricing. */
  updatedAt: Date | null;
}

const pricingColumns = { monthlyFee: bilClientPricing.monthlyFee, marginPct: bilClientPricing.marginPct, updatedAt: bilClientPricing.updatedAt };

/** A malformed or unknown id is the same not-found as in every other core. */
export async function existingClient(clientId: string): Promise<string> {
  if (!isUuid(clientId) || (await clientStatus(clientId)) === null) throw new NotFoundError();
  return clientId;
}

/**
 * The pricing of a client: what is stored and what applies. The instance defaults are read here unless the caller
 * already has them: a caller that also needs the currency passes the settings it read, so the currency and the
 * default fee and margin come from one read.
 */
export async function loadClientPricing(clientId: string, db: Executor = getDb(), settings?: StoredSettings): Promise<ClientPricing> {
  const [[row], instance] = await Promise.all([
    db.select(pricingColumns).from(bilClientPricing).where(eq(bilClientPricing.clientId, clientId)),
    settings ?? loadSettings(db),
  ]);
  return {
    monthlyFee: row?.monthlyFee ?? null,
    marginPct: row?.marginPct ?? null,
    effectiveMonthlyFee: row?.monthlyFee ?? instance.defaultMonthlyFee,
    effectiveMarginPct: row?.marginPct ?? instance.defaultMarginPct,
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function clientPricing(scope: Scope, input: { clientId: string }): Promise<ClientPricing> {
  assertAdmin(scope);
  const clientId = await existingClient(input.clientId);
  return loadClientPricing(clientId);
}

/**
 * Sets the monthly fee and the margin of one client; null in a field means "the instance default". A change
 * applies to the whole open month, which is computed on the current values until it closes (BIL-D5).
 * Audited with the names of the fields that changed, never their values.
 */
export async function setClientPricing(scope: Scope, input: ClientPricingInput): Promise<void> {
  assertAdmin(scope);
  const { clientId: rawId, monthlyFee, marginPct } = parseInput(clientPricingSchema, input);
  const clientId = await existingClient(rawId);
  await getDb().transaction(async (tx) => {
    const [current] = await tx.select(pricingColumns).from(bilClientPricing).where(eq(bilClientPricing.clientId, clientId)).for("update");
    const changed = [
      ...((current?.monthlyFee ?? null) !== monthlyFee ? ["monthlyFee"] : []),
      ...((current?.marginPct ?? null) !== marginPct ? ["marginPct"] : []),
    ];
    if (changed.length === 0) return;
    if (monthlyFee === null && marginPct === null) {
      await tx.delete(bilClientPricing).where(eq(bilClientPricing.clientId, clientId));
    } else {
      await tx
        .insert(bilClientPricing)
        .values({ clientId, monthlyFee, marginPct, updatedBy: scope.userId })
        .onConflictDoUpdate({ target: bilClientPricing.clientId, set: { monthlyFee, marginPct, updatedBy: scope.userId, updatedAt: sql`now()` } });
    }
    await record(actorOf(scope), { type: "billing.client_pricing", id: clientId, clientId }, { action: "billing.pricing_update", fields: changed }, tx);
  });
}
