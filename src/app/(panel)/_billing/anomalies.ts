import type { AdminScope } from "@/platform/domain";

// The only place the panel reads spend anomalies from.

/** The shape of `models.spendAnomalies` (task T53): one row per bot and UTC day, amounts as decimal text in USD. */
export type SpendAnomaly = {
  botId: string;
  clientId: string;
  day: string;
  spentUsd: string;
  baselineUsd: string;
  detectedAt: Date;
  updatedAt: Date;
};

// T53: replace the body with `models.spendAnomalies(scope, input)` and the type above with the core's.
export async function spendAnomalies(_scope: AdminScope, _input: { since: string }): Promise<SpendAnomaly[]> {
  return [];
}
