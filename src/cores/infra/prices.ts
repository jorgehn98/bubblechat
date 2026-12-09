import { z } from "zod";

import { record as recordAudit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";

import { dayOf, firstOfMonth, isDay } from "./internal/days";
import { MEASUREMENTS } from "./internal/measurements";
import { infPrices } from "./schema";

export interface SetPriceInput {
  measurement: (typeof MEASUREMENTS)[number];
  /** USD per unit of the measurement, a decimal text with up to 12 decimals (`"0.000462962963"`). Never a number. */
  usdPerUnit: string;
  /** `YYYY-MM-DD`, no earlier than the first day of the current UTC month. */
  effectiveFrom: string;
}

const priceSchema = z.strictObject({
  measurement: z.enum(MEASUREMENTS, "invalid"),
  usdPerUnit: z.string("invalid").regex(/^\d{1,4}(\.\d{1,12})?$/, "invalid"),
  effectiveFrom: z.string("invalid").refine(isDay, "invalid"),
});

/**
 * Sets the price of a measurement from a date on, replacing the one with that same date. The cost of a day uses the
 * latest price that began on or before it, so a price may start in the future or at the first of this month, but
 * never in a month already over: closed months do not change (`effectiveFrom: past_month`). The audit names the fields,
 * not the price. Admin only.
 */
export async function setPrice(scope: Scope, input: SetPriceInput): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(priceSchema, input);
  if (wanted.effectiveFrom < firstOfMonth(dayOf(new Date()))) throw new InvalidInputError({ effectiveFrom: "past_month" });
  await getDb().transaction(async (tx) => {
    await tx
      .insert(infPrices)
      .values({ measurement: wanted.measurement, usdPerUnit: wanted.usdPerUnit, effectiveFrom: wanted.effectiveFrom })
      .onConflictDoUpdate({ target: [infPrices.measurement, infPrices.effectiveFrom], set: { usdPerUnit: wanted.usdPerUnit } });
    await recordAudit(actorOf(scope), { type: "infra_price", id: wanted.measurement }, { action: "infra.set_price", fields: ["usdPerUnit", "effectiveFrom"] }, tx);
  });
}
