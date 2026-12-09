// The AI costs `billing` composes with. One module on purpose: it is the only place that names the source.
// T53: these two functions become `import { dailyCostByClient, costBreakdown } from "@/cores/models"` at rebase,
// with `models.dailyCostByClient` and `models.costBreakdown` declared for the consumer `billing`; until then there
// is no AI cost to read, and every month shows none. Tests replace this module with the double of `test-kit.ts`.

/** One client's AI cost on one UTC day; only days with calls or a real figure appear. Amounts are decimal text. */
export interface AiDayCost {
  clientId: string;
  day: string;
  /** The day's billable cost in USD. */
  costUsd: string;
  /** OpenRouter's figure replaced our estimate. */
  reconciled: boolean;
  estimateUsd: string;
  actualUsd: string | null;
  pendingCalls: number;
  keyMode: "instance" | "client" | "mixed";
}

/** A part of the AI cost; `key` null is what could not be attributed. Largest first. */
export interface AiCostPart {
  key: string | null;
  usd: string;
}

export interface AiCostBreakdown {
  byBot: AiCostPart[];
  byModel: AiCostPart[];
  byPurpose: AiCostPart[];
}

export interface AiDailyCostsInput {
  /** The first and last UTC day, `YYYY-MM-DD`, both included; at most 400 days. */
  from: string;
  to: string;
  /** At most 500. */
  clientIds: string[];
}

export async function aiDailyCosts(_input: AiDailyCostsInput): Promise<AiDayCost[]> {
  return [];
}

export async function aiCostBreakdown(_input: { clientId: string; from: string; to: string }): Promise<AiCostBreakdown> {
  return { byBot: [], byModel: [], byPurpose: [] };
}
