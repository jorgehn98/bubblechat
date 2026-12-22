import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { record } from "@/platform/events";
import { idSchema, parseRecord } from "@/platform/events/codes";

import { mdlBotCaps, mdlClientAccounts } from "../schema";
import { budgetNow, cacheDecision, cachedDecision, generationsOf, type BudgetDecision } from "./budget-cache";
import { startTurn, type TurnReservation } from "./running-turns";
import { capStateOf, instant, monthStartOf, readSpend, type SpendRow } from "./spend";

const budgetInputSchema = z.strictObject({ clientId: idSchema, botId: idSchema });

export type { BudgetDecision, TurnReservation };

/**
 * Whether a bot may call a model now (MDL-D12). First the client's account: one that exists and is not
 * `ready` says no. Then the bot's cap, if it has one: the known spend of the UTC month against the monthly
 * amount, and of the last hour against the hourly ceiling, all in `numeric`. The whole decision is cached for
 * 30 s per bot, because `/config` is public; `setBotSpendCap` and a change of the account drop it.
 * A visitor's turn starts with `reserveTurn` instead, which also counts the turns in progress.
 */
export async function checkBudget(input: { clientId: string; botId: string }): Promise<BudgetDecision> {
  const { clientId, botId } = parseRecord(budgetInputSchema, input, "budget check");
  const cached = cachedDecision(clientId, botId);
  if (cached) return cached;

  const seen = generationsOf(clientId, botId);
  const decision = await decide(getDb(), clientId, botId);
  cacheDecision(clientId, botId, decision, seen);
  return decision;
}

/** Whether a turn may start; if it may, it holds its place in the cap until it is released. */
export type TurnBudget = { allowed: false; reason: "cap" | "account" } | ({ allowed: true } & TurnReservation);

/**
 * The budget decision a visitor's turn starts with (MDL-D12). Unlike `checkBudget` it is never cached, and it adds to
 * the known spend what the bot's other running turns and this one are expected to cost, so turns that arrive together
 * cannot all pass on the same room. The turn is counted before the query, so of several at once each one sees those before it.
 * With no other turn running or waiting for its cost, only the known spend decides, whatever this one may cost.
 */
export async function reserveTurn(input: { clientId: string; botId: string }): Promise<TurnBudget> {
  const { clientId, botId } = parseRecord(budgetInputSchema, input, "turn budget");
  const { ahead, renew, release } = startTurn(botId);
  let admitted = false;
  try {
    const { allowed, reason = "cap" } = await decide(getDb(), clientId, botId, ahead);
    admitted = allowed;
    return allowed ? { allowed, renew, release } : { allowed, reason };
  } finally {
    if (!admitted) release();
  }
}

/**
 * Whether a bot with a spend cap has reached it, counting `turnCostsUsd`, the known costs of the steps of the turn
 * that is running: they are written when the call ends, so the stored spend does not have them yet. Read every time,
 * not cached, and it never notifies. A bot without a cap is never reached.
 */
export async function capReachedWith(db: Db, botId: string, turnCostsUsd: readonly string[]): Promise<boolean> {
  const spend = (await readSpend(db, [botId], budgetNow(), true, turnCostsUsd)).get(botId);
  return capStateOf(spend) === "reached";
}

async function decide(db: Db, clientId: string, botId: string, turnsAhead?: number): Promise<BudgetDecision> {
  const [account] = await db.select({ status: mdlClientAccounts.status }).from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId));
  if (account && account.status !== "ready") return { allowed: false, reason: "account" };

  // Most bots have no cap: their calls are not read at all.
  const [cap] = await db.select({ botId: mdlBotCaps.botId }).from(mdlBotCaps).where(eq(mdlBotCaps.botId, botId));
  if (!cap) return { allowed: true };
  const asOf = budgetNow();
  const spend = (await readSpend(db, [botId], asOf, true, [], turnsAhead)).get(botId);
  if (!spend) return { allowed: true };
  await notifyLevel(db, clientId, spend, asOf);
  return capStateOf(spend) === "reached" ? { allowed: false, reason: "cap" } : { allowed: true };
}

/**
 * Records `models.spend_cap_near` or `models.spend_cap_reached` once per level and UTC month (MDL-D12).
 * The conditional UPDATE is the lock: of several callers that see the same level at once, only the one
 * whose update returns a row records the event. Only the monthly cap notifies; the hourly ceiling blocks
 * without an event, and so do turns whose cost is not known yet. A failure here is logged with a code and never
 * changes the decision.
 */
async function notifyLevel(db: Db, clientId: string, spend: SpendRow, asOf: Date): Promise<void> {
  const level = spend.monthlySpent ? 100 : spend.near ? 80 : 0;
  if (level === 0) return;
  try {
    const month = sql`(${monthStartOf(instant(asOf))} at time zone 'utc')::date`;
    const rows = await db
      .update(mdlBotCaps)
      .set({ notifiedLevel: level, notifiedMonth: sql`${month}` })
      .where(and(eq(mdlBotCaps.botId, spend.botId), sql`(${mdlBotCaps.notifiedMonth} is distinct from ${month} or ${mdlBotCaps.notifiedLevel} < ${level})`))
      .returning({ month: sql<string>`to_char(${mdlBotCaps.notifiedMonth}, 'YYYY-MM')`, monthlyUsd: sql<string>`${mdlBotCaps.monthlyUsd}::text` });
    const [changed] = rows;
    if (!changed) return;
    await record(
      {
        // Reaching a cap is the feature working, not a failure: a warning in both cases.
        level: "warn",
        code: level === 100 ? "models.spend_cap_reached" : "models.spend_cap_near",
        clientId,
        subjectType: "bot",
        subjectId: spend.botId,
        data: { level, month: changed.month, monthlyUsd: changed.monthlyUsd },
      },
      db,
    );
  } catch (error) {
    console.error(`Spend cap notification of bot ${spend.botId} failed: ${safeErrorCode(error)}`);
  }
}
