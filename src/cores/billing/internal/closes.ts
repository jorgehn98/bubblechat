import { and, desc, eq, inArray, lte, max, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { CURRENCIES, isDecimal } from "@/platform/money";

import { bilFxRates, bilMonthCloses } from "../schema";
import { existingClient, loadClientPricing, loadSettings } from "../settings";
import { breakdownSchema, type Breakdown } from "./breakdown";
import { buildClose, type BuiltClose, type MonthSnapshot } from "./close";
import { isDay, isMonth, lastDayOfMonth, monthOf } from "./periods";

// Storage of closed months (BIL-D8), for the close job and `recloseMonth`. The caller gives only what it
// measured: the cost of each day, the manual amount and the breakdown. What sets the price (the currency, the fee,
// the margin, the commission and the exchange rates) is read here, inside the transaction that writes the close, so
// nothing that decides an amount can come from a request.

export type CloseOutcome =
  | { status: "closed"; revision: number }
  /** The month already has a close: nothing was written. */
  | { status: "exists" }
  /** A conversion has no rate yet: nothing was written, the next run tries again. */
  | { status: "no_rate" };

const money = z.string("invalid").refine((value) => isDecimal(value) && !value.startsWith("-"), "invalid");

const costsSchema = z.strictObject({
  // A month has 31 days at most.
  days: z
    .array(
      z.strictObject({ day: z.string("invalid").refine(isDay, "invalid"), aiUsd: money, aiReconciled: z.boolean("invalid"), infraUsd: money }),
      "invalid",
    )
    .max(31, "too_long"),
  manual: z.strictObject({ amount: money, currency: z.enum(CURRENCIES, "invalid") }).nullable(),
});

export type CloseCosts = z.input<typeof costsSchema>;

/** The breakdown, or how to build it from the `ai` the snapshot freezes, so its parts add up to that figure. */
export type BreakdownSource = Breakdown | ((ai: string) => Breakdown);

/** What a correction measures of the month, read once it holds the month's lock. */
export type MeasureMonth = () => Promise<{ costs: CloseCosts; breakdown: BreakdownSource }>;

export interface CloseRequest {
  clientId: string;
  /** The first day of a UTC month that has already ended. */
  month: string;
  costs: CloseCosts;
  breakdown: BreakdownSource;
  /** The clock, for tests only: production callers must not pass it. The month must be before the one this instant is in. */
  now?: Date;
}

const keyShape = { clientId: idSchema, month: z.string("invalid").refine(isMonth, "invalid") };
const requestSchema = z.strictObject({ ...keyShape, costs: costsSchema });

const checkedBreakdown = (source: BreakdownSource, ai: string): Breakdown =>
  parseInput(z.strictObject({ breakdown: breakdownSchema }), { breakdown: typeof source === "function" ? source(ai) : source }).breakdown;

const rowColumns = {
  clientId: bilMonthCloses.clientId,
  month: bilMonthCloses.month,
  revision: bilMonthCloses.revision,
  currency: bilMonthCloses.currency,
  fee: bilMonthCloses.fee,
  infra: bilMonthCloses.infra,
  ai: bilMonthCloses.ai,
  commission: bilMonthCloses.commission,
  margin: bilMonthCloses.margin,
  total: bilMonthCloses.total,
  feePct: bilMonthCloses.feePct,
  marginPct: bilMonthCloses.marginPct,
  reconciledDays: bilMonthCloses.reconciledDays,
  daysInMonth: bilMonthCloses.daysInMonth,
  fxLastDay: bilMonthCloses.fxLastDay,
  breakdown: bilMonthCloses.breakdown,
  closedAt: bilMonthCloses.closedAt,
  closedBy: bilMonthCloses.closedBy,
  closedByUser: bilMonthCloses.closedByUser,
};

export type MonthClose = typeof bilMonthCloses.$inferSelect;

const snapshotValues = (snapshot: MonthSnapshot) => ({
  currency: snapshot.currency,
  fee: snapshot.fee,
  infra: snapshot.infra,
  ai: snapshot.ai,
  commission: snapshot.commission,
  margin: snapshot.margin,
  total: snapshot.total,
  feePct: snapshot.feePct,
  marginPct: snapshot.marginPct,
  reconciledDays: snapshot.reconciledDays,
  daysInMonth: snapshot.daysInMonth,
  fxLastDay: snapshot.fxLastDay,
});

// Closing freezes a month; one still running has nothing final to freeze.
function assertEnded(month: string, now: Date): void {
  if (month >= monthOf(now.toISOString().slice(0, 10))) throw new InvalidInputError({ month: "not_ended" });
}

// numeric(14, 2): 12 integer digits.
const FITS_COLUMN = /^-?\d{1,12}\.\d{2}$/;

/**
 * The snapshot of a month from what the caller measured and what the core reads here: the settings, the client's
 * pricing and the stored rates. Throws InvalidInputError, with a code and nothing else, when an amount is
 * malformed or does not fit its column.
 */
async function snapshotIn(tx: Executor, request: { clientId: string; month: string; costs: CloseCosts }): Promise<BuiltClose> {
  const settings = await loadSettings(tx);
  // One read of the settings: the currency and the default fee and margin cannot come from two different states.
  const pricing = await loadClientPricing(request.clientId, tx, settings);
  const rates = await tx
    .select({ day: bilFxRates.day, usdPerEur: bilFxRates.usdPerEur })
    .from(bilFxRates)
    .where(lte(bilFxRates.day, lastDayOfMonth(request.month)));
  let built: BuiltClose;
  try {
    built = buildClose(request.month, {
      currency: settings.currency,
      days: request.costs.days,
      manual: request.costs.manual,
      fee: pricing.effectiveMonthlyFee,
      marginPct: pricing.effectiveMarginPct,
      feePct: settings.openrouterFeePct,
      rates,
    });
  } catch (error) {
    // A day outside the month or a malformed amount is the caller's mistake, said on its field.
    if (error instanceof RangeError) throw new InvalidInputError({ costs: "invalid" });
    throw error;
  }
  if (built.kind === "ok") {
    const { fee, infra, ai, commission, margin, total } = built.snapshot;
    // Checked here so an amount too large for its column never reaches the database, whose error would carry the parameters.
    if (![fee, infra, ai, commission, margin, total].every((value) => FITS_COLUMN.test(value))) throw new InvalidInputError({ costs: "out_of_range" });
  }
  return built;
}

/**
 * Serialises everything that writes a client's month, until the transaction ends. Without it a correction that
 * read "no revision yet" could lose to the job's revision 1 and fail on the primary key.
 */
const lockMonth = (tx: Executor, clientId: string, month: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bil_month_close:${clientId}:${month}`}, 0))`);

/**
 * Freezes a month that has ended for a client: inserts revision 1 and leaves it. Idempotent: if the month already
 * has a close (of any revision) nothing is written, and two calls at once write one row: they take turns on the
 * month's lock and the primary key (client, month, revision) is the backstop. For the close job, which has no scope.
 */
export async function closeMonth(request: CloseRequest & { by: "job" }): Promise<CloseOutcome> {
  const { now = new Date(), by: _by, breakdown, ...rest } = request;
  const { clientId, month, costs } = parseInput(requestSchema, rest);
  assertEnded(month, now);
  return getDb().transaction(async (tx) => {
    await lockMonth(tx, clientId, month);
    const [existing] = await tx
      .select({ revision: bilMonthCloses.revision })
      .from(bilMonthCloses)
      .where(and(eq(bilMonthCloses.clientId, clientId), eq(bilMonthCloses.month, month)))
      .limit(1);
    if (existing) return { status: "exists" } as const;
    const built = await snapshotIn(tx, { clientId, month, costs });
    if (built.kind === "no_rate") return { status: "no_rate" } as const;
    await tx.insert(bilMonthCloses).values({
      clientId,
      month,
      revision: 1,
      ...snapshotValues(built.snapshot),
      breakdown: checkedBreakdown(breakdown, built.snapshot.ai),
      closedBy: "job",
    });
    return { status: "closed", revision: 1 } as const;
  });
}

// A correction reads through the pool while its transaction holds one of its connections. One at a time in this
// process: otherwise enough of them waiting for the lock would leave the one that holds it without a connection to
// read with, and none would ever finish.
let corrections: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const result = corrections.then(run);
  corrections = result.catch(() => {});
  return result;
}

/**
 * The admin's correction of a closed month: appends `revision = max + 1` and keeps every earlier revision. A
 * month never closed gets its revision 1 from the admin. Concurrent calls, the close job's included, take turns
 * on the month's transaction-scoped advisory lock, so each gets its own revision, and `measure` runs once the lock
 * is held, so a later revision never has older costs. Audited with the field name, never an amount.
 */
export async function recloseMonthWith(
  scope: Scope,
  key: { clientId: string; month: string },
  measure: MeasureMonth,
  now: Date = new Date(),
): Promise<CloseOutcome> {
  assertAdmin(scope);
  const { clientId, month } = parseInput(z.strictObject(keyShape), key);
  assertEnded(month, now);
  await existingClient(clientId);
  return oneAtATime(() =>
    getDb().transaction(async (tx) => {
      await lockMonth(tx, clientId, month);
      const measured = await measure();
      const { costs } = parseInput(z.strictObject({ costs: costsSchema }), { costs: measured.costs });
      const built = await snapshotIn(tx, { clientId, month, costs });
      if (built.kind === "no_rate") return { status: "no_rate" } as const;
      const [latest] = await tx
        .select({ revision: max(bilMonthCloses.revision) })
        .from(bilMonthCloses)
        .where(and(eq(bilMonthCloses.clientId, clientId), eq(bilMonthCloses.month, month)));
      const revision = (latest?.revision ?? 0) + 1;
      await tx.insert(bilMonthCloses).values({
        clientId,
        month,
        revision,
        ...snapshotValues(built.snapshot),
        breakdown: checkedBreakdown(measured.breakdown, built.snapshot.ai),
        closedBy: "admin",
        closedByUser: scope.userId,
      });
      await record(actorOf(scope), { type: "billing.month_close", id: month, clientId }, { action: revision === 1 ? "billing.month_close" : "billing.month_reclose", fields: ["revision"] }, tx);
      return { status: "closed", revision } as const;
    }),
  );
}

/** The latest revision of a client's month, or null if it was never closed. */
export async function latestClose(clientId: string, month: string): Promise<MonthClose | null> {
  const [row] = await getDb()
    .select(rowColumns)
    .from(bilMonthCloses)
    .where(and(eq(bilMonthCloses.clientId, clientId), eq(bilMonthCloses.month, month)))
    .orderBy(desc(bilMonthCloses.revision))
    .limit(1);
  return row ?? null;
}

/** The latest revision of each of these months of these clients that was closed, in one read. */
export async function latestCloses(clientIds: readonly string[], months: readonly string[]): Promise<MonthClose[]> {
  if (clientIds.length === 0 || months.length === 0) return [];
  return getDb()
    .selectDistinctOn([bilMonthCloses.clientId, bilMonthCloses.month], rowColumns)
    .from(bilMonthCloses)
    .where(and(inArray(bilMonthCloses.clientId, [...clientIds]), inArray(bilMonthCloses.month, [...months])))
    .orderBy(bilMonthCloses.clientId, bilMonthCloses.month, desc(bilMonthCloses.revision));
}

/** Which of these clients already have a close of the month. */
export async function closedClients(clientIds: readonly string[], month: string): Promise<Set<string>> {
  if (clientIds.length === 0) return new Set();
  const rows = await getDb()
    .selectDistinct({ clientId: bilMonthCloses.clientId })
    .from(bilMonthCloses)
    .where(and(inArray(bilMonthCloses.clientId, [...clientIds]), eq(bilMonthCloses.month, month)));
  return new Set(rows.map((row) => row.clientId));
}
