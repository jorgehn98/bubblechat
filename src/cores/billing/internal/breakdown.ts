import { z } from "zod";

import { isDecimal } from "@/platform/money";

// The admin's breakdown of a closed month: where the cost came from, in the currency of the close, as decimal
// text. It is stored as JSON next to the snapshot, so it is checked on the way in. A null key is the part that
// could not be attributed.

/** Most rows of each list: a client has a handful of bots and models, so this only bounds a bad input. */
export const MAX_BREAKDOWN_ROWS = 500;

const amount = z.string("invalid").refine((value) => isDecimal(value), "invalid");
const botId = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, "invalid");
// Model ids carry slashes and colons (`vendor/model:variant`); control characters never belong in one.
const model = z
  .string()
  .min(1, "invalid")
  .max(200, "invalid")
  // oxlint-disable-next-line no-control-regex
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "invalid");
const purpose = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "invalid");

export const breakdownSchema = z.strictObject({
  byBot: z.array(z.strictObject({ botId: botId.nullable(), amount }), "invalid").max(MAX_BREAKDOWN_ROWS, "too_long"),
  byModel: z.array(z.strictObject({ model: model.nullable(), amount }), "invalid").max(MAX_BREAKDOWN_ROWS, "too_long"),
  byPurpose: z.array(z.strictObject({ purpose: purpose.nullable(), amount }), "invalid").max(MAX_BREAKDOWN_ROWS, "too_long"),
});

export type Breakdown = z.infer<typeof breakdownSchema>;

export const EMPTY_BREAKDOWN: Breakdown = { byBot: [], byModel: [], byPurpose: [] };
