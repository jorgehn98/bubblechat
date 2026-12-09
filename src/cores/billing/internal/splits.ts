import { add, compare, div, mul, round, sub, sum } from "@/platform/money";

import type { AiCostBreakdown, AiCostPart } from "./ai-costs";
import type { Breakdown } from "./breakdown";
import type { SplitPart, Splits } from "./types";

// The AI at cost of a month split by bot, model and purpose (BIL-D16): each part takes the share of `amounts.ai`
// that its USD cost is of all of them, so the parts add up to the figure of the month, in its currency.

export function proportionalParts(total: string | null, parts: readonly AiCostPart[]): SplitPart[] {
  if (total === null) return parts.map(({ key }) => ({ key, amount: null }));
  const whole = sum(parts.map((part) => part.usd));
  if (compare(whole, "0") === 0) {
    // A cost with nothing to attribute it to still has to add up.
    return compare(total, "0") > 0 ? [{ key: null, amount: total }] : parts.map(({ key }) => ({ key, amount: "0.00" }));
  }
  const amounts = parts.map((part) => div(mul(total, part.usd), whole, 2));
  // The cents lost or gained by rounding go to the largest part. With many tiny parts rounded up, taking them all
  // from it could leave it below zero: what it cannot give is taken from the next.
  let residue = sub(total, sum(amounts));
  const largestFirst = parts.map((_, index) => index).toSorted((a, b) => compare((parts[b] as AiCostPart).usd, (parts[a] as AiCostPart).usd));
  for (const index of largestFirst) {
    const adjusted = add(amounts[index] as string, residue);
    if (compare(adjusted, "0") >= 0) {
      amounts[index] = adjusted;
      break;
    }
    amounts[index] = "0";
    residue = adjusted;
  }
  return parts.map(({ key }, index) => ({ key, amount: round(amounts[index] as string, 2) }));
}

export const splitsOf = (total: string | null, usd: AiCostBreakdown): Splits => ({
  byBot: proportionalParts(total, usd.byBot),
  byModel: proportionalParts(total, usd.byModel),
  byPurpose: proportionalParts(total, usd.byPurpose),
});

/** The splits as a close stores them. `total` is the `ai` of its snapshot, so no part is unknown. */
export function storedBreakdown(total: string, usd: AiCostBreakdown): Breakdown {
  const { byBot, byModel, byPurpose } = splitsOf(total, usd);
  return {
    byBot: byBot.map(({ key, amount }) => ({ botId: key, amount: amount as string })),
    byModel: byModel.map(({ key, amount }) => ({ model: key, amount: amount as string })),
    byPurpose: byPurpose.map(({ key, amount }) => ({ purpose: key, amount: amount as string })),
  };
}

export const splitsFromStored = ({ byBot, byModel, byPurpose }: Breakdown): Splits => ({
  byBot: byBot.map(({ botId, amount }) => ({ key: botId, amount })),
  byModel: byModel.map(({ model, amount }) => ({ key: model, amount })),
  byPurpose: byPurpose.map(({ purpose, amount }) => ({ key: purpose, amount })),
});
