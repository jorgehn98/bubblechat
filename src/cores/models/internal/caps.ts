import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { record as audit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { mdlBotCaps } from "../schema";
import { budgetNow, invalidateBot } from "./budget-cache";
import { capStateOf, readSpend, type CapState } from "./spend";
import { current } from "./upsert";

export const MAX_CAP_STATE_IDS = 200;

// numeric(12, 4): up to eight integer digits and four decimals, and above zero.
const monthlyUsdSchema = z
  .string("invalid")
  .regex(/^\d{1,8}(\.\d{1,4})?$/, "invalid")
  .refine((value) => Number(value) > 0, "invalid")
  .nullable();

const setCapSchema = z.strictObject({ clientId: idSchema, botId: idSchema, monthlyUsd: monthlyUsdSchema });

/**
 * Sets or removes (`null`) the monthly spend cap of a bot, in USD credits as decimal text. The panel
 * passes the client of the bot, since models cannot import bots. A new amount starts the notifications
 * over, and the cached budget decision of the bot is dropped so the change shows at once.
 */
export async function setBotSpendCap(scope: Scope, input: { clientId: string; botId: string; monthlyUsd: string | null }): Promise<void> {
  assertAdmin(scope);
  const { clientId, botId, monthlyUsd } = parseInput(setCapSchema, input);
  await getDb().transaction(async (tx) => {
    if (monthlyUsd === null) {
      const removed = await tx.delete(mdlBotCaps).where(eq(mdlBotCaps.botId, botId)).returning({ botId: mdlBotCaps.botId });
      if (removed.length === 0) return;
    } else {
      // A cap kept at the same amount keeps what it already notified; any other amount starts over.
      await tx
        .insert(mdlBotCaps)
        .values({ botId, clientId, monthlyUsd, updatedBy: scope.userId })
        .onConflictDoUpdate({
          target: mdlBotCaps.botId,
          set: {
            clientId,
            monthlyUsd,
            notifiedLevel: sql`case when ${current(mdlBotCaps, mdlBotCaps.monthlyUsd)} = ${monthlyUsd}::numeric then ${current(mdlBotCaps, mdlBotCaps.notifiedLevel)} else 0 end`,
            notifiedMonth: sql`case when ${current(mdlBotCaps, mdlBotCaps.monthlyUsd)} = ${monthlyUsd}::numeric then ${current(mdlBotCaps, mdlBotCaps.notifiedMonth)} else null end`,
            updatedBy: scope.userId,
            updatedAt: sql`now()`,
          },
        });
    }
    await audit(actorOf(scope), { type: "bot_spend_cap", id: botId, clientId }, { action: "models.set_bot_spend_cap", fields: ["monthlyUsd"] }, tx);
  });
  invalidateBot(botId);
}

/** A bot's cap and spend for the admin: exact decimal text in USD credits, an estimate (MDL-D4). */
export interface BotSpendCap {
  /** `null`: no cap. */
  monthlyUsd: string | null;
  /** The hourly ceiling derived from the cap: 10 % of it, at least 0.50 USD; `null` without a cap. */
  hourlyUsd: string | null;
  /** Known cost of the bot's calls since the start of the UTC month, every purpose. */
  spentMonthUsd: string;
  /** The same over the last hour. */
  spentHourUsd: string;
  /** Calls of the month whose cost is not known yet: the spend is an estimate and may be higher. */
  pendingCalls: number;
  /** `reached`: the bot is blocked now (monthly cap or hourly ceiling); `near`: 80 % of the monthly cap or more. */
  state: CapState;
}

export async function botSpendCap(scope: Scope, botId: string): Promise<BotSpendCap> {
  assertAdmin(scope);
  const id = parseInput(idSchema, botId);
  const row = (await readSpend(getDb(), [id], budgetNow())).get(id);
  return {
    monthlyUsd: row?.monthlyUsd ?? null,
    hourlyUsd: row?.hourlyUsd ?? null,
    spentMonthUsd: row?.spentMonthUsd ?? "0",
    spentHourUsd: row?.spentHourUsd ?? "0",
    pendingCalls: row?.pendingCalls ?? 0,
    state: capStateOf(row),
  };
}

const botIdsSchema = z.array(z.unknown(), "invalid").max(MAX_CAP_STATE_IDS, "too_long");

/** Which of up to 200 bots have a monthly cap, in one query. Malformed ids cannot match a bot and are dropped. */
export async function cappedBots(scope: Scope, botIds: readonly string[]): Promise<Set<string>> {
  assertAdmin(scope);
  const ids = parseInput(botIdsSchema, botIds).filter((id) => idSchema.safeParse(id).success) as string[];
  if (ids.length === 0) return new Set();
  const rows = await getDb().select({ botId: mdlBotCaps.botId }).from(mdlBotCaps).where(inArray(mdlBotCaps.botId, ids));
  return new Set(rows.map((row) => row.botId));
}

/**
 * For the badge of the bot list: the bots, of up to 200, whose cap is `near` or `reached`. Bots without a
 * cap, or under 80 %, are not in the map. Malformed ids cannot match a bot and are dropped. One query.
 */
export async function capStates(scope: Scope, botIds: readonly string[]): Promise<Map<string, "near" | "reached">> {
  assertAdmin(scope);
  const ids = parseInput(botIdsSchema, botIds).filter((id) => idSchema.safeParse(id).success) as string[];
  const states = new Map<string, "near" | "reached">();
  for (const [id, row] of await readSpend(getDb(), [...new Set(ids)], budgetNow(), true)) {
    const state = capStateOf(row);
    if (state === "near" || state === "reached") states.set(id, state);
  }
  return states;
}
