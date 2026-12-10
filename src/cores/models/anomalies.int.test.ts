import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { detectAnomalies, spendAnomalies } from "./index";
import { addDays, utcDay } from "./internal/days";
import { mdlCalls, mdlSpendAnomalies } from "./schema";

const db = createDb(inject("testDatabaseUrl"), { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

// A year no other test writes in: the detection looks at every bot that spent on these two days.
const NOW = new Date("2025-03-20T12:10:00Z");
const TODAY = "2025-03-20";

let counter = 0;
const newBot = () => {
  counter += 1;
  return { clientId: `cli_anomaly_${counter}`, botId: `bot_anomaly_${counter}` };
};

/** A known cost `daysAgo` days before today. */
const spend = (bot: { clientId: string; botId: string }, daysAgo: number, costUsd: string) =>
  db.insert(mdlCalls).values({
    ...bot,
    turnId: randomUUID(),
    step: 0,
    at: new Date(`${addDays(TODAY, -daysAgo)}T08:00:00Z`),
    purpose: "chat",
    keyMode: "instance",
    modelRequested: "openai/gpt-x",
    outcome: "completed",
    costState: "known",
    costUsd,
  });

const found = async ({ botId }: { botId: string }) =>
  (await db.select().from(mdlSpendAnomalies).where(eq(mdlSpendAnomalies.botId, botId))).map(({ day, spentUsd, baselineUsd }) => ({ day, spentUsd, baselineUsd }));

const eventsOf = async ({ clientId }: { clientId: string }) =>
  (await listEvents({ clientId, limit: 50 }, db)).items.map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

describe("detectAnomalies", () => {
  it("without a week of history flags more than 5 USD in a day, a bot born today included", async () => {
    const [born, atLimit, young] = [newBot(), newBot(), newBot()];
    await spend(born, 0, "5.01");
    await spend(atLimit, 0, "5");
    // Six complete days: still no history, whatever the baseline.
    await spend(young, 6, "0.01");
    await spend(young, 0, "4");

    await detectAnomalies({ now: NOW });

    expect(await found(born)).toEqual([{ day: TODAY, spentUsd: "5.010000000000", baselineUsd: "0.000000000000" }]);
    expect(await found(atLimit)).toEqual([]);
    expect(await found(young)).toEqual([]);
  });

  it("with history flags three times the average of the last 14 days and at least 1 USD more", async () => {
    const [flagged, short, small, steady] = [newBot(), newBot(), newBot(), newBot()];
    // 7 USD in the 14 days before today: 0.50 a day, days without spend counting 0 and older ones not at all.
    for (const bot of [flagged, short]) {
      await spend(bot, 30, "100");
      await spend(bot, 14, "7");
    }
    await spend(flagged, 0, "1.5");
    await spend(short, 0, "1.49");
    // Nine times the average, but less than 1 USD above it.
    await spend(small, 14, "1.4");
    await spend(small, 0, "0.9");
    // 1 USD and more above the average, but not three times it.
    await spend(steady, 14, "28");
    await spend(steady, 0, "5.99");

    await detectAnomalies({ now: NOW });

    expect(await found(flagged)).toEqual([{ day: TODAY, spentUsd: "1.500000000000", baselineUsd: "0.500000000000" }]);
    for (const bot of [short, small, steady]) expect(await found(bot)).toEqual([]);
  });

  it("averages from the bot's first day, and also looks at yesterday", async () => {
    const bot = newBot();
    // Seven complete days before yesterday, 7 USD: 1 a day.
    await spend(bot, 8, "7");
    await spend(bot, 1, "3");

    await detectAnomalies({ now: NOW });

    expect(await found(bot)).toEqual([{ day: addDays(TODAY, -1), spentUsd: "3.000000000000", baselineUsd: "1.000000000000" }]);
  });

  it("records one event per bot and day, and keeps the row up with a spend that grows", async () => {
    const bot = newBot();
    await spend(bot, 0, "6");
    await detectAnomalies({ now: NOW });
    const later = new Date(NOW.getTime() + 3_600_000);
    await detectAnomalies({ now: later });
    const [row] = await db.select().from(mdlSpendAnomalies).where(eq(mdlSpendAnomalies.botId, bot.botId));
    expect(row).toMatchObject({ detectedAt: NOW, updatedAt: NOW });

    await spend(bot, 0, "2");
    await detectAnomalies({ now: later });

    const [grown] = await db.select().from(mdlSpendAnomalies).where(eq(mdlSpendAnomalies.botId, bot.botId));
    expect(grown).toMatchObject({ clientId: bot.clientId, spentUsd: "8.000000000000", detectedAt: NOW, updatedAt: later });
    expect(await eventsOf(bot)).toEqual([
      {
        level: "warn",
        code: "models.spend_anomaly",
        subjectType: "bot",
        subjectId: bot.botId,
        // Rounded to cents in the event; the row above keeps the exact figure.
        data: { day: TODAY, spentUsd: "6.00", baselineUsd: "0.00" },
      },
    ]);
  });
});

const row = (botId: string, updatedAt: Date) =>
  db.insert(mdlSpendAnomalies).values({ botId, clientId: "cli_anomaly_read", day: utcDay(updatedAt), spentUsd: "6", baselineUsd: "0", detectedAt: updatedAt, updatedAt });

describe("spendAnomalies", () => {
  const today = utcDay(new Date());

  it("lists what changed since a day, latest first, for the admin only", async () => {
    const at = (daysAgo: number) => new Date(`${addDays(today, -daysAgo)}T00:00:00Z`);
    await row("bot_read_old", at(11));
    await row("bot_read_edge", at(10));
    await row("bot_read_new", at(1));

    const listed = await spendAnomalies(admin, { since: addDays(today, -10) });
    expect(listed.map((anomaly) => anomaly.botId).filter((id) => id.startsWith("bot_read_"))).toEqual(["bot_read_new", "bot_read_edge"]);
    expect(listed[0]).toMatchObject({ clientId: "cli_anomaly_read", spentUsd: "6.000000000000", baselineUsd: "0.000000000000" });

    await expect(spendAnomalies({ kind: "client", userId: randomUUID(), clientId: "cli_anomaly_read" }, { since: today })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(spendAnomalies(admin, { since: addDays(today, -91) })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(spendAnomalies(admin, { since: "yesterday" })).rejects.toBeInstanceOf(InvalidInputError);
  });
});
