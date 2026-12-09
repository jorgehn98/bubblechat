import { z } from "zod";

import { compare, CURRENCIES, isDecimal, round } from "@/platform/money";

// Amounts reach the core as decimal text, never as numbers: "5.5", "-10", "1500.00". The limits are those of
// the columns (see schema.ts) and of the screen: commission 0 to 100 %, margin -100 to 1000 %, fee 0 to
// 1,000,000, all with at most 2 decimals. A valid value is stored with exactly 2 decimals.

export const LIMITS = {
  feePct: { min: "0", max: "100" },
  marginPct: { min: "-100", max: "1000" },
  monthlyFee: { min: "0", max: "1000000" },
} as const;

/** The defaults while the settings row does not exist: the ones the table gives a new row. */
export const DEFAULT_SETTINGS = {
  currency: "EUR",
  openrouterFeePct: "5.50",
  defaultMonthlyFee: "0.00",
  defaultMarginPct: "0.00",
  taxes: "excluded",
} as const;

/** Whether `value` is decimal text with at most 2 decimals inside `limits`: what the commands accept, and so what the formula accepts. */
export function withinLimits(value: unknown, { min, max }: { min: string; max: string }): boolean {
  return isDecimal(value, { maxDecimals: 2 }) && compare(value as string, min) >= 0 && compare(value as string, max) <= 0;
}

/** `invalid`: not decimal text or more than 2 decimals. `out_of_range`: outside the limits. */
const amount = ({ min, max }: { min: string; max: string }) =>
  z.string("invalid").transform((value, context) => {
    if (!isDecimal(value, { maxDecimals: 2 })) {
      context.addIssue({ code: "custom", message: "invalid" });
      return value;
    }
    if (compare(value, min) < 0 || compare(value, max) > 0) {
      context.addIssue({ code: "custom", message: "out_of_range" });
      return value;
    }
    return round(value, 2);
  });

const feePct = amount(LIMITS.feePct);
const marginPct = amount(LIMITS.marginPct);
const monthlyFee = amount(LIMITS.monthlyFee);

const currency = z.enum(CURRENCIES, "invalid");
const taxes = z.enum(["excluded", "included"], "invalid");

/** A patch of the instance's billing settings: every field is optional and none can be null. */
export const instanceBillingPatchSchema = z.strictObject({
  currency: currency.optional(),
  openrouterFeePct: feePct.optional(),
  defaultMonthlyFee: monthlyFee.optional(),
  defaultMarginPct: marginPct.optional(),
  taxes: taxes.optional(),
});

export type InstanceBillingPatch = z.input<typeof instanceBillingPatchSchema>;

/** A client's own fee and margin; null means "the instance default". */
export const clientPricingSchema = z.strictObject({
  clientId: z.string("invalid"),
  monthlyFee: monthlyFee.nullable(),
  marginPct: marginPct.nullable(),
});

export type ClientPricingInput = z.input<typeof clientPricingSchema>;
