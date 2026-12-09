import { and, desc, eq, max, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { existingClient } from "../settings";
import { bilMonthCloses } from "../schema";
import { breakdownSchema, type Breakdown } from "./breakdown";
import { buildClose, type MonthSnapshot } from "./close";
import type { FormulaInput } from "./formula";
import { isMonth } from "./periods";

// Storage of closed months (BIL-D8). Internal until the close job and the panel use it: the inputs come from the
// caller, who reads `models` and `infra`, so the formula here never changes when they are wired in.

export type CloseOutcome =
  | { status: "closed"; revision: number }
  /** The month already has a close: nothing was written. */
  | { status: "exists" }
  /** A conversion has no rate yet: nothing was written, the next run tries again. */
  | { status: "no_rate" };

export interface CloseRequest {
  clientId: string;
  /** The first day of a UTC month. */
  month: string;
  /** The formula's inputs for the whole month: the days, the fee and margin that applied, the rates. */
  inputs: FormulaInput;
  breakdown: Breakdown;
}

const keySchema = z.strictObject({
  clientId: idSchema,
  month: z.string("invalid").refine(isMonth, "invalid"),
});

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

function parseRequest(request: CloseRequest) {
  const { clientId, month } = parseInput(keySchema, { clientId: request.clientId, month: request.month });
  const breakdown = parseInput(breakdownSchema, request.breakdown);
  return { clientId, month, breakdown };
}

function snapshotOf(month: string, inputs: FormulaInput) {
  try {
    return buildClose(month, inputs);
  } catch (error) {
    // A day outside the month or a malformed amount is the caller's mistake, said on its field.
    if (error instanceof RangeError) throw new InvalidInputError({ inputs: "invalid" });
    throw error;
  }
}

/**
 * Serialises everything that writes a client's month, until the transaction ends. Without it a correction that
 * read "no revision yet" could lose to the job's revision 1 and fail on the primary key.
 */
const lockMonth = (tx: Executor, clientId: string, month: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bil_month_close:${clientId}:${month}`}, 0))`);

/**
 * Freezes a month for a client: inserts revision 1 and leaves it. Idempotent: if the month already has a
 * close (of any revision) nothing is written, and two calls at once write one row: they take turns on the
 * month's lock and the primary key (client, month, revision) is the backstop. For the close job, which has no scope.
 */
export async function closeMonth(request: CloseRequest & { by: "job" }): Promise<CloseOutcome> {
  const { clientId, month, breakdown } = parseRequest(request);
  const built = snapshotOf(month, request.inputs);
  if (built.kind === "no_rate") return { status: "no_rate" };
  return getDb().transaction(async (tx) => {
    await lockMonth(tx, clientId, month);
    const inserted = await tx
      .insert(bilMonthCloses)
      .values({ clientId, month, revision: 1, ...snapshotValues(built.snapshot), breakdown, closedBy: "job" })
      .onConflictDoNothing()
      .returning({ revision: bilMonthCloses.revision });
    return inserted.length === 0 ? ({ status: "exists" } as const) : ({ status: "closed", revision: 1 } as const);
  });
}

/**
 * The admin's correction of a closed month: appends `revision = max + 1` and keeps every earlier revision. A
 * month never closed gets its revision 1 from the admin. Concurrent calls, the close job's included, take turns
 * on the month's transaction-scoped advisory lock, so each gets its own revision. Audited with the field name,
 * never an amount.
 */
export async function recloseMonthWith(
  scope: Scope,
  key: { clientId: string; month: string },
  inputs: FormulaInput,
  breakdown: Breakdown,
): Promise<CloseOutcome> {
  assertAdmin(scope);
  const request = parseRequest({ ...key, inputs, breakdown });
  await existingClient(request.clientId);
  const built = snapshotOf(request.month, inputs);
  if (built.kind === "no_rate") return { status: "no_rate" };
  return getDb().transaction(async (tx) => {
    await lockMonth(tx, request.clientId, request.month);
    const [latest] = await tx
      .select({ revision: max(bilMonthCloses.revision) })
      .from(bilMonthCloses)
      .where(and(eq(bilMonthCloses.clientId, request.clientId), eq(bilMonthCloses.month, request.month)));
    const revision = (latest?.revision ?? 0) + 1;
    await tx.insert(bilMonthCloses).values({
      clientId: request.clientId,
      month: request.month,
      revision,
      ...snapshotValues(built.snapshot),
      breakdown: request.breakdown,
      closedBy: "admin",
      closedByUser: scope.userId,
    });
    await record(
      actorOf(scope),
      { type: "billing.month_close", id: request.month, clientId: request.clientId },
      { action: "billing.month_reclose", fields: ["revision"] },
      tx,
    );
    return { status: "closed", revision } as const;
  });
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
