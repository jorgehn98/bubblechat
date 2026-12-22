import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { auditFor } from "@/platform/audit";
import { createDb } from "@/platform/db/client";
import { closeDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { botSpendCap, cappedBots, capStates, checkBudget, reserveTurn, setBotSpendCap } from "./index";
import { resetBudgetCache } from "./internal/budget-cache";
import { mdlBotCaps, mdlCalls, mdlClientAccounts } from "./schema";

const db = createDb(inject("testDatabaseUrl"), { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

// A fixed clock, so months and hours are exact: the spend windows are measured from it, not from the database's now().
const JUNE_15 = Date.UTC(2026, 5, 15, 12, 0, 0);
let now = JUNE_15;
const minutes = (count: number) => count * 60_000;

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  await closeDb();
  await db.$client.end({ timeout: 5 });
});
beforeEach(() => {
  now = JUNE_15;
  resetBudgetCache(() => now);
});

let counter = 0;
const ids = () => {
  counter += 1;
  return { clientId: `cli_budget_${counter}`, botId: `bot_budget_${counter}` };
};

async function seedCall(
  { clientId, botId }: { clientId: string; botId: string },
  costUsd: string | null,
  at: number,
  options: { state?: "known" | "pending" | "unavailable"; purpose?: "chat" | "analytics" | "embedding" | "rerank"; turnId?: string; step?: number; settledAt?: number } = {},
) {
  const state = options.state ?? (costUsd === null ? "pending" : "known");
  await db.insert(mdlCalls).values({
    turnId: options.turnId ?? randomUUID(),
    step: options.step ?? 0,
    at: new Date(at),
    clientId,
    botId,
    purpose: options.purpose ?? "chat",
    keyMode: "instance",
    modelRequested: "openai/gpt-x",
    outcome: "completed",
    costState: state,
    costUsd,
    settledAt: options.settledAt === undefined ? null : new Date(options.settledAt),
  });
}

async function capEvents(clientId: string) {
  const page = await listEvents({ clientId, limit: 50 }, db);
  return page.items.filter((event) => event.code.startsWith("models.spend_cap_")).map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));
}

const account = (clientId: string, status: "pending" | "ready" | "failed" | "disabled") =>
  db.insert(mdlClientAccounts).values({ clientId, source: "manual", status, keyEnc: status === "ready" ? "v1:placeholder" : null });

const cap = (target: { clientId: string; botId: string }, monthlyUsd: string | null) => setBotSpendCap(admin, { ...target, monthlyUsd });

describe("checkBudget", () => {
  it("allows a bot without a cap, whatever it has spent, and records nothing", async () => {
    const target = ids();
    await seedCall(target, "999.5", JUNE_15 - minutes(5));
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(await capEvents(target.clientId)).toEqual([]);
  });

  it("allows a bot under its cap and reports exact decimal sums over every purpose", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "0.1", JUNE_15 - minutes(60 * 24));
    await seedCall(target, "0.2", JUNE_15 - minutes(60 * 24 * 2), { purpose: "embedding" });
    await seedCall(target, "0.9", JUNE_15 - minutes(10), { purpose: "analytics" });
    await seedCall(target, "0.05", JUNE_15 - minutes(5), { purpose: "rerank" });

    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(await botSpendCap(admin, target.botId)).toEqual({
      monthlyUsd: "10.0000",
      hourlyUsd: "1.0000",
      spentMonthUsd: "1.250000000000",
      spentHourUsd: "0.950000000000",
      pendingCalls: 0,
      state: "ok",
    });
    expect(await capEvents(target.clientId)).toEqual([]);
  });

  it("warns once at 80 % and once at 100 %, and blocks from 100 % with the reason cap", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "8", JUNE_15 - minutes(60 * 24 * 3));

    expect(await checkBudget(target)).toEqual({ allowed: true });
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ state: "near" });
    expect(await capEvents(target.clientId)).toEqual([
      { level: "warn", code: "models.spend_cap_near", subjectType: "bot", subjectId: target.botId, data: { level: 80, month: "2026-06", monthlyUsd: "10.0000" } },
    ]);

    await seedCall(target, "2", JUNE_15 - minutes(60 * 24 * 3));
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ state: "reached", spentMonthUsd: "10.000000000000" });
    expect((await capEvents(target.clientId)).map((event) => event.code).toSorted()).toEqual(["models.spend_cap_near", "models.spend_cap_reached"]);
  });

  it("records the event once when many checks see the same level at the same moment", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "9", JUNE_15 - minutes(60 * 24 * 3));
    await Promise.all(Array.from({ length: 12 }, () => checkBudget(target)));
    expect(await capEvents(target.clientId)).toHaveLength(1);
  });

  it("reaches 100 % directly, with a single reached event and no near event", async () => {
    const target = ids();
    await cap(target, "5");
    await seedCall(target, "5", JUNE_15 - minutes(60 * 24 * 3));
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
    expect((await capEvents(target.clientId)).map((event) => event.code)).toEqual(["models.spend_cap_reached"]);
  });

  it("blocks on the hourly ceiling, 10 % of the cap, without an event, and lets go when the hour passes", async () => {
    const target = ids();
    await cap(target, "100");
    await seedCall(target, "9.99", JUNE_15 - minutes(30));
    expect(await checkBudget(target)).toEqual({ allowed: true });

    await seedCall(target, "0.01", JUNE_15 - minutes(1));
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ monthlyUsd: "100.0000", hourlyUsd: "10.0000", spentHourUsd: "10.000000000000", state: "reached" });
    expect(await capEvents(target.clientId)).toEqual([]);

    now = JUNE_15 + minutes(31);
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: true });
  });

  it("never lets the hourly ceiling fall below 0.50 USD", async () => {
    const target = ids();
    await cap(target, "1");
    await seedCall(target, "0.49", JUNE_15 - minutes(10));
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect((await botSpendCap(admin, target.botId)).hourlyUsd).toBe("0.5000");
    await seedCall(target, "0.01", JUNE_15 - minutes(9));
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
  });

  it("counts the calendar month in UTC: the last call of the previous month does not count, the first instant of the month does", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "9", Date.UTC(2026, 4, 31, 23, 59, 59, 999));
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect((await botSpendCap(admin, target.botId)).spentMonthUsd).toBe("0");

    await seedCall(target, "10", Date.UTC(2026, 5, 1, 0, 0, 0, 0));
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });

    // The next month starts from zero again, and notifies again.
    now = Date.UTC(2026, 6, 1, 0, 30);
    resetBudgetCache(() => now);
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect((await botSpendCap(admin, target.botId)).spentMonthUsd).toBe("0");
  });

  it("notifies again in a new month", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "9", Date.UTC(2026, 5, 3));
    await checkBudget(target);

    now = Date.UTC(2026, 6, 10, 9);
    resetBudgetCache(() => now);
    await seedCall(target, "9", Date.UTC(2026, 6, 2));
    await checkBudget(target);
    resetBudgetCache(() => now);
    await checkBudget(target);

    expect((await capEvents(target.clientId)).map((event) => event.data.month).toSorted()).toEqual(["2026-06", "2026-07"]);
  });

  it("does not count a cost that is not known yet, and says how many are missing", async () => {
    const target = ids();
    await cap(target, "1");
    await seedCall(target, null, JUNE_15 - minutes(5), { state: "pending" });
    await seedCall(target, null, JUNE_15 - minutes(6), { state: "pending" });
    await seedCall(target, null, JUNE_15 - minutes(7), { state: "unavailable" });
    await seedCall(target, null, Date.UTC(2026, 4, 20), { state: "pending" });

    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ spentMonthUsd: "0", spentHourUsd: "0", pendingCalls: 2, state: "ok" });
  });

  it("keeps bots apart", async () => {
    const [first, second] = [ids(), ids()];
    await cap(first, "1");
    await cap(second, "1");
    await seedCall(first, "1", JUNE_15 - minutes(60 * 24));
    expect(await checkBudget(first)).toEqual({ allowed: false, reason: "cap" });
    expect(await checkBudget(second)).toEqual({ allowed: true });
  });

  describe("cache", () => {
    it("keeps a decision for 30 seconds and decides again after", async () => {
      const target = ids();
      await cap(target, "10");
      expect(await checkBudget(target)).toEqual({ allowed: true });
      await seedCall(target, "10", JUNE_15 - minutes(60 * 24));

      now = JUNE_15 + 29_999;
      expect(await checkBudget(target)).toEqual({ allowed: true });
      now = JUNE_15 + 30_000;
      expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
    });

    it("drops the decision of the bot when its cap changes or goes away, and only of that bot", async () => {
      const [target, other] = [ids(), ids()];
      await cap(target, "10");
      await cap(other, "10");
      await seedCall(target, "6", JUNE_15 - minutes(60 * 24));
      await seedCall(other, "6", JUNE_15 - minutes(60 * 24));
      expect(await checkBudget(target)).toEqual({ allowed: true });
      expect(await checkBudget(other)).toEqual({ allowed: true });

      await cap(target, "5");
      expect(await checkBudget(target)).toEqual({ allowed: false, reason: "cap" });
      await cap(other, "5");
      await cap(target, null);
      expect(await checkBudget(target)).toEqual({ allowed: true });
      expect(await checkBudget(other)).toEqual({ allowed: false, reason: "cap" });
    });
  });

  describe("when the client's OpenRouter account is not ready", () => {
    it.each(["pending", "failed", "disabled"] as const)("says no with the reason account when it is %s, before looking at the cap", async (status) => {
      const target = ids();
      await account(target.clientId, status);
      expect(await checkBudget(target)).toEqual({ allowed: false, reason: "account" });
    });

    it("answers account, not cap, when both apply, and allows a ready account under its cap", async () => {
      const [broken, healthy] = [ids(), ids()];
      await cap(broken, "1");
      await seedCall(broken, "5", JUNE_15 - minutes(60 * 24));
      await account(broken.clientId, "failed");
      expect(await checkBudget(broken)).toEqual({ allowed: false, reason: "account" });

      await cap(healthy, "10");
      await account(healthy.clientId, "ready");
      expect(await checkBudget(healthy)).toEqual({ allowed: true });
    });

    it("allows a client without an account row, which uses the instance key", async () => {
      expect(await checkBudget(ids())).toEqual({ allowed: true });
    });
  });
});

/** The turns admitted out of `count` that arrive at the same moment. */
async function burst(target: { clientId: string; botId: string }, count: number) {
  const answers = await Promise.all(Array.from({ length: count }, () => reserveTurn(target)));
  return { admitted: answers.flatMap((answer) => (answer.allowed ? [answer] : [])), refused: answers.flatMap((answer) => (answer.allowed ? [] : [answer.reason])) };
}

describe("reserveTurn", () => {
  it("counts the turns already running, so a burst stops at the ceiling, and frees their room when they end", async () => {
    const target = ids();
    await cap(target, "1");
    // No history: each turn counts 0.01 USD against the hourly ceiling of 0.50.
    const { admitted, refused } = await burst(target, 60);
    expect(admitted).toHaveLength(50);
    expect(refused).toEqual(Array.from({ length: 10 }, () => "cap"));

    for (const turn of admitted) turn.release();
    expect((await burst(target, 1)).admitted).toHaveLength(1);
  });

  it("expects a turn to cost what the bot's recent turns cost, all their steps together", async () => {
    const target = ids();
    await cap(target, "10");
    const turnId = randomUUID();
    await seedCall(target, "0.1", JUNE_15 - minutes(120), { turnId });
    await seedCall(target, "0.2", JUNE_15 - minutes(119), { turnId, step: 1 });
    await seedCall(target, "0.5", JUNE_15 - minutes(118));
    // Other purposes are not turns: they count as spend and not in the average.
    await seedCall(target, "0.00001", JUNE_15 - minutes(117), { purpose: "embedding" });
    // 0.40 USD a turn on average, against an hourly ceiling of 1.
    expect((await burst(target, 6)).admitted).toHaveLength(2);
  });

  it("does not take a history of free answers as a promise that the next ones are free", async () => {
    const target = ids();
    await cap(target, "1");
    await seedCall(target, "0", JUNE_15 - minutes(5));
    expect((await burst(target, 60)).admitted).toHaveLength(50);

    // Nor do they lower what a paid one is expected to cost: 0.10 USD, with 0.40 left of the ceiling.
    const mixed = ids();
    await cap(mixed, "1");
    for (let turn = 0; turn < 9; turn += 1) await seedCall(mixed, "0", JUNE_15 - minutes(5));
    await seedCall(mixed, "0.1", JUNE_15 - minutes(5));
    expect((await burst(mixed, 10)).admitted).toHaveLength(4);
  });

  it("admits a turn whose expected cost fits exactly, and refuses the one that would pass the ceiling", async () => {
    const target = ids();
    await cap(target, "10");
    // 0.50 USD a turn against an hourly ceiling of 1.
    await seedCall(target, "0.5", JUNE_15 - minutes(120));
    expect((await burst(target, 3)).admitted).toHaveLength(2);
  });

  it("admits an exact fit also when the average cost of a turn has no exact decimal", async () => {
    const target = ids();
    await cap(target, "1");
    // 0.50 USD over three turns, and 0.50 left both in the month and in the hour: three more fit exactly.
    for (const costUsd of ["0.1", "0.2", "0.2"]) await seedCall(target, costUsd, JUNE_15 - minutes(120));
    expect((await burst(target, 4)).admitted).toHaveLength(3);
  });

  it("always admits the only turn of a bot with room, whatever its turns cost", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "9.9", JUNE_15 - minutes(60 * 24));
    const { admitted, refused } = await burst(target, 2);
    expect(admitted).toHaveLength(1);
    expect(refused).toEqual(["cap"]);
    admitted[0]?.release();
    expect((await burst(target, 1)).admitted).toHaveLength(1);
  });

  it("reads the spend every time, whatever checkBudget has cached", async () => {
    const target = ids();
    await cap(target, "10");
    expect(await checkBudget(target)).toEqual({ allowed: true });
    await seedCall(target, "10", JUNE_15 - minutes(60 * 24));
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(await reserveTurn(target)).toEqual({ allowed: false, reason: "cap" });
  });

  it("notifies the known spend only, never what the running turns may cost", async () => {
    const target = ids();
    await cap(target, "1");
    expect((await burst(target, 60)).refused).toHaveLength(10);
    await seedCall(target, "0.6", JUNE_15 - minutes(60 * 24));
    // 0.60 known plus 50 running turns of 0.60: far over the cap, and still no event.
    expect(await reserveTurn(target)).toEqual({ allowed: false, reason: "cap" });
    expect(await capEvents(target.clientId)).toEqual([]);

    await seedCall(target, "0.4", JUNE_15 - minutes(60 * 24));
    await reserveTurn(target);
    expect((await capEvents(target.clientId)).map((event) => event.code)).toEqual(["models.spend_cap_reached"]);
  });

  it("stops counting a turn that was lost after 5 minutes, and keeps one that renews", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "2", JUNE_15 - minutes(60 * 24));
    const [turn] = (await burst(target, 1)).admitted;
    now = JUNE_15 + minutes(4);
    turn?.renew();
    now = JUNE_15 + minutes(8);
    expect(await reserveTurn(target)).toEqual({ allowed: false, reason: "cap" });
    now = JUNE_15 + minutes(9);
    expect((await burst(target, 1)).admitted).toHaveLength(1);
  });

  it("counts a cancelled turn until its cost is known, for 10 minutes at most", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "1", JUNE_15 - minutes(60 * 24));
    await seedCall(target, null, JUNE_15 - minutes(1), { settledAt: JUNE_15 });
    expect(await reserveTurn(target)).toEqual({ allowed: false, reason: "cap" });
    now = JUNE_15 + minutes(10);
    expect((await burst(target, 1)).admitted).toHaveLength(1);
  });

  it("does not limit a bot without a cap, and refuses one whose account is not ready", async () => {
    const [free, broken] = [ids(), ids()];
    await seedCall(free, "50", JUNE_15 - minutes(5));
    expect((await burst(free, 80)).admitted).toHaveLength(80);
    await account(broken.clientId, "failed");
    expect(await reserveTurn(broken)).toEqual({ allowed: false, reason: "account" });
  });
});

describe("setBotSpendCap", () => {
  it("rejects amounts that are not a positive decimal with at most four places and eight integer digits", async () => {
    const target = ids();
    for (const monthlyUsd of ["0", "0.0000", "-1", "1e3", "12345678901", "123456789", "1.23456", "", " 5", "5 ", "NaN", ".5", "5."]) {
      await expect(cap(target, monthlyUsd)).rejects.toBeInstanceOf(InvalidInputError);
    }
    await expect(setBotSpendCap(admin, { ...target, monthlyUsd: 5 as unknown as string })).rejects.toBeInstanceOf(InvalidInputError);
    expect(await db.select().from(mdlBotCaps).where(eq(mdlBotCaps.botId, target.botId))).toEqual([]);
    for (const monthlyUsd of ["0.0001", "99999999.9999", "10", "12.5"]) await cap(target, monthlyUsd);
  });

  it("stores the cap, replaces it, removes it with null, and audits field names only", async () => {
    const target = ids();
    await cap(target, "25.5");
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ monthlyUsd: "25.5000", hourlyUsd: "2.5500", state: "ok" });
    await cap(target, "30");
    expect((await botSpendCap(admin, target.botId)).monthlyUsd).toBe("30.0000");
    await cap(target, null);
    expect(await botSpendCap(admin, target.botId)).toMatchObject({ monthlyUsd: null, hourlyUsd: null, state: "none" });

    const history = await auditFor({ type: "bot_spend_cap", id: target.botId }, { limit: 10 }, db);
    expect(history.items.map((entry) => entry.change)).toEqual([
      { action: "models.set_bot_spend_cap", fields: ["monthlyUsd"] },
      { action: "models.set_bot_spend_cap", fields: ["monthlyUsd"] },
      { action: "models.set_bot_spend_cap", fields: ["monthlyUsd"] },
    ]);
    expect(history.items.every((entry) => entry.subject.clientId === target.clientId && entry.actor.id === admin.userId)).toBe(true);
    // The amounts as values, quoted: a bare "30" would also match inside ids and timestamps.
    expect(JSON.stringify(history.items)).not.toMatch(/"25\.5(000)?"|"30(\.0000)?"/);
  });

  it("starts the notifications over when the amount changes, and keeps them when it does not", async () => {
    const target = ids();
    await cap(target, "10");
    await seedCall(target, "9", JUNE_15 - minutes(60 * 24 * 3));
    await checkBudget(target);
    expect(await capEvents(target.clientId)).toHaveLength(1);

    await cap(target, "10.0");
    await checkBudget(target);
    expect(await capEvents(target.clientId)).toHaveLength(1);
    expect((await db.select().from(mdlBotCaps).where(eq(mdlBotCaps.botId, target.botId)))[0]).toMatchObject({ notifiedLevel: 80, notifiedMonth: "2026-06-01" });

    await cap(target, "11");
    expect((await db.select().from(mdlBotCaps).where(eq(mdlBotCaps.botId, target.botId)))[0]).toMatchObject({ notifiedLevel: 0, notifiedMonth: null });
    await cap(target, "10");
    await checkBudget(target);
    expect(await capEvents(target.clientId)).toHaveLength(2);
  });

  it("is for the admin only: a client scope gets ForbiddenError and nothing is written", async () => {
    const target = ids();
    const client: Scope = { kind: "client", userId: randomUUID(), clientId: target.clientId };
    await expect(setBotSpendCap(client, { ...target, monthlyUsd: "5" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(botSpendCap(client, target.botId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(capStates(client, [target.botId])).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.select().from(mdlBotCaps).where(eq(mdlBotCaps.botId, target.botId))).toEqual([]);
  });
});

describe("botSpendCap", () => {
  it("shows the spend of a bot without a cap", async () => {
    const target = ids();
    await seedCall(target, "1.25", JUNE_15 - minutes(60 * 24));
    expect(await botSpendCap(admin, target.botId)).toEqual({
      monthlyUsd: null,
      hourlyUsd: null,
      spentMonthUsd: "1.250000000000",
      spentHourUsd: "0",
      pendingCalls: 0,
      state: "none",
    });
  });
});

describe("cappedBots", () => {
  it("names the bots botSpendCap reports a cap for, in one answer, for the admin only", async () => {
    const [none, capped, removed] = [ids(), ids(), ids()];
    await cap(capped, "10");
    await cap(removed, "10");
    await cap(removed, null);
    const asked = [none, capped, removed].map((target) => target.botId);

    const found = await cappedBots(admin, [...asked, "not an id"]);
    for (const botId of asked) expect(found.has(botId)).toBe((await botSpendCap(admin, botId)).monthlyUsd !== null);
    expect([...found]).toEqual([capped.botId]);
    await expect(cappedBots({ kind: "client", userId: randomUUID(), clientId: capped.clientId }, asked)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("capStates", () => {
  it("lists only the bots near or at their cap, with one answer for many bots", async () => {
    const [none, ok, near, reached] = [ids(), ids(), ids(), ids()];
    for (const target of [ok, near, reached]) await cap(target, "10");
    await seedCall(none, "50", JUNE_15 - minutes(60 * 24));
    await seedCall(ok, "1", JUNE_15 - minutes(60 * 24));
    await seedCall(near, "8", JUNE_15 - minutes(60 * 24));
    await seedCall(reached, "10", JUNE_15 - minutes(60 * 24));

    const states = await capStates(admin, [none, ok, near, reached, near].map((target) => target.botId));
    expect([...states].toSorted()).toEqual([[near.botId, "near"], [reached.botId, "reached"]].toSorted());
  });

  it("drops malformed ids, accepts an empty list and up to 200 ids, and rejects more", async () => {
    expect(await capStates(admin, [])).toEqual(new Map());
    expect(await capStates(admin, ["not an id", "x".repeat(300), "'; drop table mdl_calls; --"])).toEqual(new Map());
    expect(await capStates(admin, Array.from({ length: 200 }, (_, index) => `bot_many_${index}`))).toEqual(new Map());
    await expect(capStates(admin, Array.from({ length: 201 }, (_, index) => `bot_many_${index}`))).rejects.toBeInstanceOf(InvalidInputError);
  });
});
