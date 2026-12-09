import { randomUUID } from "node:crypto";

import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import { contactRetention, getForm, LeadsStoreError, purgeExpired, retentionImpact, setRetention } from ".";
import { ledLeads } from "./schema";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const db = () => getDb();

// The purge is global: every test starts without expired leads left by other files or other tests, so its counts are only its own.
const flush = async () => {
  while ((await purgeExpired({ limit: 500 })).deleted > 0);
};
beforeAll(() => runMigrations(url));
beforeEach(flush);
afterAll(() => closeDb());

async function newBot(): Promise<{ clientId: string; botId: string }> {
  const clientId = (await createClient(admin, { name: `Retention ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId };
}

interface Age {
  months?: number;
  days?: number;
  minutes?: number;
}

/** A lead created `age` ago; a negative part makes it younger (months 3, minutes -1 is a minute short of three months). */
async function lead(bot: { clientId: string; botId: string }, { months = 0, days = 0, minutes = 0 }: Age): Promise<string> {
  const email = `lead.${randomUUID().slice(0, 8)}@example.com`;
  const rows = await db().execute<{ id: string }>(sql`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at, updated_at)
    values (${bot.botId}, ${bot.clientId}, gen_random_uuid(), gen_random_uuid(), 'es', jsonb_build_object('email', ${email}::text), ${email},
      now() - make_interval(months => ${months}, days => ${days}, mins => ${minutes}), now())
    returning id`);
  return (rows[0] as { id: string }).id;
}

async function remaining(candidates: string[]): Promise<string[]> {
  const rows = await db().select({ id: ledLeads.id }).from(ledLeads).where(inArray(ledLeads.id, candidates));
  return candidates.filter((id) => rows.some((row) => row.id === id));
}

describe("setRetention", () => {
  it("creates the disabled form when there is none, stores the period, and audits the field name once per change", async () => {
    const { clientId, botId } = await newBot();
    expect((await getForm(admin, botId)).retentionMonths).toBe(24);

    await setRetention(admin, botId, 6);
    const form = await getForm(admin, botId);
    expect(form).toMatchObject({ retentionMonths: 6, enabled: false, fields: [{ key: "email", type: "email", required: true }] });
    await setRetention(admin, botId, 6);
    await setRetention(admin, botId, 120);
    expect((await getForm(admin, botId)).retentionMonths).toBe(120);

    const entries = (await auditFor({ type: "bot", id: botId }, { limit: 10 })).items.filter((entry) => entry.change.action === "leads.set_retention");
    expect(entries.map((entry) => [entry.subject.clientId, entry.change.fields, entry.actor.id])).toEqual([
      [clientId, ["retentionMonths"], admin.userId],
      [clientId, ["retentionMonths"], admin.userId],
    ]);
  });

  it("refuses periods outside 1 to 120, a client scope, and a bot that does not exist", async () => {
    const { clientId, botId } = await newBot();
    for (const months of [0, 121, 2.5, -3, Number.NaN]) {
      expect(await setRetention(admin, botId, months).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
    expect(await setRetention(asClient(clientId), botId, 3).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await retentionImpact(asClient(clientId), botId, 3).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    for (const call of [() => setRetention(admin, randomUUID(), 3), () => setRetention(admin, "not-an-id", 3), () => retentionImpact(admin, randomUUID(), 3)]) {
      expect(await call().catch((error: unknown) => error)).toBeInstanceOf(NotFoundError);
    }
    expect((await getForm(admin, botId)).retentionMonths).toBe(24);
  });
});

describe("contactRetention", () => {
  it("gives the bot's period to the admin and to its client user, and null for another client's bot or an unknown one", async () => {
    const mine = await newBot();
    const other = await newBot();
    const client = asClient(mine.clientId);
    // No form yet: the default.
    expect(await contactRetention(client, mine.botId)).toBe(24);
    await setRetention(admin, mine.botId, 6);
    expect(await contactRetention(admin, mine.botId)).toBe(6);
    expect(await contactRetention(client, mine.botId)).toBe(6);
    expect(await contactRetention(asClient(other.clientId), mine.botId)).toBeNull();
    for (const botId of [randomUUID(), "not-an-id"]) expect(await contactRetention(admin, botId)).toBeNull();
  });
});

describe("retentionImpact", () => {
  it("counts the bot's leads created longer ago than the new period, and not another bot's", async () => {
    const mine = await newBot();
    const other = await newBot();
    for (const months of [2, 5, 8]) await lead(mine, { months });
    await lead(other, { months: 30 });

    expect(await retentionImpact(admin, mine.botId, 24)).toBe(0);
    expect(await retentionImpact(admin, mine.botId, 6)).toBe(1);
    expect(await retentionImpact(admin, mine.botId, 3)).toBe(2);
    expect(await retentionImpact(admin, mine.botId, 1)).toBe(3);
    expect(await retentionImpact(admin, other.botId, 24)).toBe(1);
    expect(await retentionImpact(admin, mine.botId, 0).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
  });
});

describe("purgeExpired", () => {
  it("deletes only what is past its own bot's period, a minute either side of the limit, 24 months when the bot has no form", async () => {
    const short = await newBot();
    const byDefault = await newBot();
    const long = await newBot();
    await setRetention(admin, short.botId, 3);
    await setRetention(admin, long.botId, 36);

    const expired: string[] = [];
    const kept: string[] = [];
    for (const [bot, months] of [[short, 3], [byDefault, 24], [long, 36]] as const) {
      expired.push(await lead(bot, { months, minutes: 1 }));
      kept.push(await lead(bot, { months, minutes: -1 }));
    }
    // The same age is expired for one bot and kept for another: 6 months old.
    expired.push(await lead(short, { months: 6 }));
    kept.push(await lead(byDefault, { months: 6 }), await lead(long, { months: 6 }));

    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: expired.length });
    expect(await remaining([...expired, ...kept])).toEqual(kept);
    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 0 });
  });

  it("deletes at most `limit` per call, so the caller loops until it gets less", async () => {
    const bot = await newBot();
    const ids = [];
    for (let index = 0; index < 5; index++) ids.push(await lead(bot, { months: 25 + index }));
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 2 });
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 2 });
    expect(await remaining(ids)).toHaveLength(1);
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 1 });
    expect(await remaining(ids)).toEqual([]);
  });

  it("refuses a batch outside 1 to 500, and does not touch another client's leads when a period is lowered", async () => {
    for (const limit of [0, 501, 1.5, Number.NaN]) {
      expect(await purgeExpired({ limit }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
    const mine = await newBot();
    const other = await newBot();
    await setRetention(admin, mine.botId, 1);
    const own = await lead(mine, { days: 40 });
    const foreign = await lead(other, { days: 40 });
    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 1 });
    expect(await remaining([own, foreign])).toEqual([foreign]);
  });

  it("runs each batch under a statement timeout of its own, which does not outlive the batch", async () => {
    const bot = await newBot();
    await lead(bot, { months: 30 });
    await db().execute(sql.raw("create table retention_timeout_probe (setting text)"));
    await db().execute(sql.raw(`create function retention_timeout_probe() returns trigger language plpgsql as $$ begin insert into retention_timeout_probe values (current_setting('statement_timeout')); return old; end $$`));
    await db().execute(sql.raw("create trigger retention_timeout_probe before delete on led_leads for each row execute function retention_timeout_probe()"));
    try {
      expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 1 });
      expect((await db().execute<{ setting: string }>(sql.raw("select setting from retention_timeout_probe"))).map((row) => row.setting)).toEqual(["1min"]);
      expect((await db().execute<{ setting: string }>(sql.raw("select current_setting('statement_timeout') as setting")))[0]?.setting).toBe("0");
    } finally {
      await db().execute(sql.raw("drop trigger retention_timeout_probe on led_leads"));
      await db().execute(sql.raw("drop function retention_timeout_probe()"));
      await db().execute(sql.raw("drop table retention_timeout_probe"));
    }
  });

  it("fails with a store error that carries only its code when the database refuses", async () => {
    const bot = await newBot();
    await lead(bot, { months: 30 });
    await db().execute(sql.raw(`create function retention_blocked() returns trigger language plpgsql as $$ begin raise exception 'blocked'; end $$`));
    await db().execute(sql.raw("create trigger retention_blocked before delete on led_leads for each row execute function retention_blocked()"));
    try {
      const error = await purgeExpired({ limit: 500 }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LeadsStoreError);
      expect(error).toMatchObject({ code: "P0001", message: "Leads store failed: P0001" });
      expect((error as Error).cause).toBeUndefined();
    } finally {
      await db().execute(sql.raw("drop trigger retention_blocked on led_leads"));
      await db().execute(sql.raw("drop function retention_blocked()"));
    }
  });

});
