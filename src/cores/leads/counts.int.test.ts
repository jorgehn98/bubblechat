import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { countLeads } from "./index";
import { ledLeads } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const march = { since: new Date("2026-03-01T00:00:00.000Z"), until: new Date("2026-04-01T00:00:00.000Z") };

async function newBot(): Promise<{ clientId: string; botId: string }> {
  const clientId = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${clientId}, ${`lead-counts-${clientId}`})`);
  const [row] = await db.execute<{ id: string }>(
    sql`insert into bot_bots (client_id, name, system_prompt, model) values (${clientId}, 'bot', 'prompt', 'openai/gpt-5.5') returning id`,
  );
  return { clientId, botId: (row as { id: string }).id };
}

const lead = (side: { clientId: string; botId: string }, appearanceId: string, createdAt: string, test = false) =>
  db.insert(ledLeads).values({
    ...side,
    test,
    appearanceId,
    conversationId: randomUUID(),
    language: "es",
    data: { email: "ana@example.test" },
    emailNorm: "ana@example.test",
    createdAt: new Date(createdAt),
  });

describe("countLeads", () => {
  it("counts per client, bot and appearance the leads created from `since` up to `until`, excluded", async () => {
    const one = await newBot();
    const [app1, app2] = [randomUUID(), randomUUID()];
    await lead(one, app1, "2026-03-01T00:00:00.000Z");
    await lead(one, app1, "2026-03-31T23:59:59.999Z");
    await lead(one, app2, "2026-03-15T00:00:00Z");
    await lead(one, app2, "2026-02-28T23:59:59.999Z");
    await lead(one, app2, "2026-04-01T00:00:00.000Z");

    expect(await countLeads(admin, { by: "appearance", ...march, botId: one.botId })).toEqual({ [app1]: 2, [app2]: 1 });
    expect(await countLeads(admin, { by: "bot", ...march, ids: [one.botId] })).toEqual({ [one.botId]: 3 });
    expect(await countLeads(admin, { by: "client", since: march.since, clientId: one.clientId })).toEqual({ [one.clientId]: 4 });
  });

  it("leaves out the contacts of the panel's test conversations (LED-D22)", async () => {
    const one = await newBot();
    const app = randomUUID();
    await lead(one, app, "2026-03-02T00:00:00Z");
    await lead(one, app, "2026-03-03T00:00:00Z", true);

    expect(await countLeads(admin, { by: "appearance", ...march, botId: one.botId })).toEqual({ [app]: 1 });
    expect(await countLeads(asClient(one.clientId), { by: "client", ...march })).toEqual({ [one.clientId]: 1 });
  });

  it("gives a client user only its own client's, and answers foreign, unknown and malformed ids the same", async () => {
    const [a, b] = [await newBot(), await newBot()];
    await lead(a, randomUUID(), "2026-03-02T00:00:00Z");
    await lead(b, randomUUID(), "2026-03-02T00:00:00Z");
    const asA = asClient(a.clientId);

    expect(await countLeads(asA, { by: "client", ...march, ids: [a.clientId, b.clientId] })).toEqual({ [a.clientId]: 1 });
    expect(await countLeads(asA, { by: "bot", ...march })).toEqual({ [a.botId]: 1 });
    for (const botId of [b.botId, randomUUID(), "not-a-uuid"]) {
      expect(await countLeads(asA, { by: "appearance", ...march, botId })).toEqual({});
      expect(await countLeads(asA, { by: "bot", ...march, ids: [botId] })).toEqual({});
    }
    expect(await countLeads(asA, { by: "bot", ...march, clientId: b.clientId })).toEqual({});
    expect(await countLeads(admin, { by: "bot", ...march, clientId: "nope" })).toEqual({});
    expect(await countLeads(asClient("nope"), { by: "bot", ...march })).toEqual({});
    await expect(countLeads(admin, { by: "bot", since: "2026-12-01" as unknown as Date })).rejects.toBeInstanceOf(InvalidInputError);
  });
});
