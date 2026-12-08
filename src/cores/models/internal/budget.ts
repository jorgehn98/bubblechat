import { z } from "zod";

import { idSchema, parseRecord } from "@/platform/events/codes";

const budgetInputSchema = z.strictObject({ clientId: idSchema, botId: idSchema });

export interface BudgetDecision {
  allowed: boolean;
}

/** Whether a bot may call a model now. Stage 1 has no spend caps (they arrive in stage 3), so it always allows. */
export async function checkBudget(input: { clientId: string; botId: string }): Promise<BudgetDecision> {
  parseRecord(budgetInputSchema, input, "budget check");
  return { allowed: true };
}