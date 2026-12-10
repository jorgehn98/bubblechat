import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { setBotSpendCap } from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { publicStatus } from ".";

// The real budget check, with nothing simulated: spend rows and account rows in the database decide.
const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

const text = {
  es: { statusPaused: "En pausa.", statusUnavailable: "No estamos.", statusLimit: "Límite alcanzado." },
  en: { statusPaused: "Paused.", statusUnavailable: "We are away.", statusLimit: "Limit reached." },
};

async function seed() {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const { id: appearanceId } = await createAppearance(admin, botId, { name: "Acme", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right", texts: text });
  return { clientId, botId, appearanceId };
}

// Seeded with SQL: a core does not read another's tables.
const spend = (target: { clientId: string; botId: string }, costUsd: string) =>
  db.execute(sql`
    insert into mdl_calls (turn_id, step, client_id, bot_id, purpose, key_mode, model_requested, outcome, cost_state, cost_usd)
    values (${randomUUID()}, 0, ${target.clientId}, ${target.botId}, 'chat', 'instance', 'openai/gpt-x', 'completed', 'known', ${costUsd}::numeric)`);

describe("publicStatus with the real budget", () => {
  it("is limit_reached with the appearance's text once the bot has spent its cap, and active again when the cap is lifted", async () => {
    const target = await seed();
    await setBotSpendCap(admin, { clientId: target.clientId, botId: target.botId, monthlyUsd: "5" });
    expect(await publicStatus({ appearanceId: target.appearanceId, language: "es" })).toEqual({ state: "active" });

    await spend(target, "5");
    // The decision of the last check is cached for 30 s; setting the cap again drops it, as the panel does.
    await setBotSpendCap(admin, { clientId: target.clientId, botId: target.botId, monthlyUsd: "5" });
    expect(await publicStatus({ appearanceId: target.appearanceId, language: "es" })).toEqual({ state: "limit_reached", message: text.es.statusLimit });
    expect(await publicStatus({ appearanceId: target.appearanceId, language: "en" })).toEqual({ state: "limit_reached", message: text.en.statusLimit });

    // Changing the cap shows at once, without waiting for the cache.
    await setBotSpendCap(admin, { clientId: target.clientId, botId: target.botId, monthlyUsd: null });
    expect(await publicStatus({ appearanceId: target.appearanceId, language: "es" })).toEqual({ state: "active" });
  });

  it("is unavailable, never limit_reached, while the client's OpenRouter account is not ready, and never says why", async () => {
    const target = await seed();
    await db.execute(sql`insert into mdl_client_accounts (client_id, source, status) values (${target.clientId}, 'managed', 'pending')`);
    const status = await publicStatus({ appearanceId: target.appearanceId, language: "en" });
    expect(status).toEqual({ state: "unavailable", message: text.en.statusUnavailable });
    expect(Object.keys(status).toSorted()).toEqual(["message", "state"]);
  });
});
