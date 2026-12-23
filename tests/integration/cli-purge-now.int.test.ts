import { randomUUID } from "node:crypto";

import { sql, type SQL } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { run } from "@/cli/commands/purge-now";
import { createAlertKey, ingestAlert, purgeExpired as purgeAlerts } from "@/cores/alerts";
import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { purgeExpired as purgeConversations, setRetention as setConversationRetention } from "@/cores/conversations";
import { defineForm, purgeExpired as purgeLeads, setRetention as setLeadRetention } from "@/cores/leads";
import { purgeDue } from "@/crosscut/privacy";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const db = () => getDb();

let out = "";
let err = "";

beforeAll(() => runMigrations(url));
afterAll(() => closeDb());
// The purge is global: each test starts with nothing due, whatever earlier files left.
beforeEach(async () => {
  while ((await purgeConversations({ limit: 500 })).deleted > 0);
  while ((await purgeLeads({ limit: 500 })).deleted > 0);
  while ((await purgeAlerts({ limit: 500 })).deleted > 0);
  out = "";
  err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
  vi.spyOn(console, "error").mockImplementation((...args) => void (err += `${args.join(" ")}\n`));
});
afterEach(() => vi.restoreAllMocks());

async function seedBot() {
  const clientId = (await createClient(admin, { name: `Purge ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
  const alertKey = (await createAlertKey(admin, clientId)).key;
  return { clientId, botId, appearanceId, alertKey };
}
type Bot = Awaited<ReturnType<typeof seedBot>>;

/** A bot that keeps conversations and leads 3 months. */
async function shortBot() {
  const bot = await seedBot();
  await defineForm(admin, bot.botId, { enabled: true, fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }] });
  await setConversationRetention(admin, bot.botId, 3);
  await setLeadRetention(admin, bot.botId, 3);
  return bot;
}

/** Conversations whose last message is at `last` (null: a session that never got one), written straight to the table. */
async function conversations(bot: Bot, last: SQL | null, { expires = sql`now() + interval '1 day'`, createdAt = last ?? sql`now() - interval '3 days'`, count = 1 } = {}): Promise<string[]> {
  const rows = await db().execute<{ id: string }>(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
    select ${bot.clientId}, ${bot.botId}, ${bot.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      ${createdAt}, ${expires}, ${last ?? sql`null`}
    from generate_series(1, ${count}::int) returning id`);
  return rows.map((row) => row.id);
}

async function leads(bot: Bot, createdAt: SQL, count = 1): Promise<string[]> {
  const rows = await db().execute<{ id: string }>(sql`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
    select ${bot.botId}, ${bot.clientId}, gen_random_uuid(), ${bot.appearanceId}, 'es', jsonb_build_object('email', 'secret.person@example.test'), 'secret.person@example.test', ${createdAt}
    from generate_series(1, ${count}::int) returning id`);
  return rows.map((row) => row.id);
}

/** Alerts of the bot's client, stored through the core and then dated `receivedAt`. */
async function alerts(bot: Bot, receivedAt: SQL, count = 1): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const result = await ingestAlert({ key: bot.alertKey, body: { level: "info", source: "n8n", title: `alert ${randomUUID()}` } });
    if (result.kind !== "accepted") throw new Error(result.kind);
    ids.push(result.id);
  }
  await db().execute(sql`update alr_alerts set received_at = ${receivedAt} where id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  return ids;
}

const monthsAgo = (months: number, slack: "older" | "newer") =>
  slack === "older" ? sql`now() - make_interval(months => ${months}::int) - interval '1 minute'` : sql`now() - make_interval(months => ${months}::int) + interval '1 minute'`;

const remaining = async (table: "cnv_conversations" | "led_leads", botIds: string[]) =>
  (await db().execute<{ id: string }>(sql`select id from ${sql.identifier(table)} where bot_id in (${sql.join(botIds.map((id) => sql`${id}`), sql`, `)}) order by id`)).map((row) => row.id);

const remainingAlerts = async (ids: string[]) =>
  (await db().execute<{ id: string }>(sql`select id from alr_alerts where id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) order by id`)).map((row) => row.id);

const purgeEvents = async () => (await listEvents({ code: "privacy.purged", limit: 50 })).items.length;

describe("purge-now", () => {
  it("counts in a dry run exactly what the real run then deletes, on both sides of every cutoff", async () => {
    const short = await shortBot();
    const byDefault = await seedBot(); // 12 months of conversations, 24 of leads
    const goneConversations = [
      ...(await conversations(short, monthsAgo(3, "older"))),
      ...(await conversations(byDefault, monthsAgo(12, "older"))),
      // A session without messages, a day and a minute after its token expired.
      ...(await conversations(byDefault, null, { expires: sql`now() - interval '1 day' - interval '1 minute'` })),
    ];
    const keptConversations = [
      ...(await conversations(short, monthsAgo(3, "newer"))),
      ...(await conversations(byDefault, monthsAgo(12, "newer"))),
      ...(await conversations(byDefault, null, { expires: sql`now() - interval '1 day' + interval '1 minute'` })),
      // Opened long ago and still in use: the last message counts, not the opening.
      ...(await conversations(byDefault, sql`now()`, { createdAt: sql`now() - interval '30 months'` })),
    ];
    const goneLeads = [...(await leads(short, monthsAgo(3, "older"))), ...(await leads(byDefault, monthsAgo(24, "older")))];
    const keptLeads = [...(await leads(short, monthsAgo(3, "newer"))), ...(await leads(byDefault, monthsAgo(24, "newer")))];
    // Alerts are kept 90 days from their reception, whatever the bot.
    const goneAlerts = await alerts(short, sql`now() - interval '90 days' - interval '1 minute'`);
    const keptAlerts = await alerts(byDefault, sql`now() - interval '90 days' + interval '1 minute'`);
    const bots = [short.botId, byDefault.botId];
    const events = await purgeEvents();

    expect(await run(["--dry-run"])).toBe(0);
    expect(out).toBe("purge-now (dry run, nothing deleted): conversations=3 leads=2 alerts=1\n");
    expect(await remainingAlerts([...goneAlerts, ...keptAlerts])).toEqual([...goneAlerts, ...keptAlerts].toSorted());
    expect(await remaining("cnv_conversations", bots)).toEqual([...goneConversations, ...keptConversations].toSorted());
    expect(await remaining("led_leads", bots)).toEqual([...goneLeads, ...keptLeads].toSorted());
    expect(await purgeEvents()).toBe(events);

    out = "";
    expect(await run([])).toBe(0);
    expect(out).toBe("purge-now: deleted conversations=3 leads=2 alerts=1 complete=true\n");
    expect(await remainingAlerts([...goneAlerts, ...keptAlerts])).toEqual(keptAlerts);
    expect(await remaining("cnv_conversations", bots)).toEqual(keptConversations.toSorted());
    expect(await remaining("led_leads", bots)).toEqual(keptLeads.toSorted());
    expect(await purgeEvents()).toBe(events + 1);
    expect(err).toBe("");
  });

  it("counts past a batch in a dry run, and two purges at once delete each due row once", async () => {
    // The counts are of the whole database: what other files of the run left due goes first.
    await purgeDue();
    const bot = await seedBot();
    await conversations(bot, monthsAgo(30, "older"), { count: 1203 });
    await leads(bot, monthsAgo(30, "older"), 1101);
    const [kept] = await conversations(bot, sql`now()`);
    await db().execute(sql`
      insert into alr_alerts (client_id, level, source, title, fingerprint, received_at)
      select ${bot.clientId}, 'info', 'n8n', 'old', md5(random()::text || n), now() - interval '100 days' from generate_series(1, 501) n`);

    expect(await purgeDue({ dryRun: true })).toEqual({ conversations: 1203, leads: 1101, alerts: 501, complete: true });

    // The CLI and the daily job call the same function.
    const [first, second] = await Promise.all([purgeDue(), purgeDue()]);
    expect(first.conversations + second.conversations).toBe(1203);
    expect(first.leads + second.leads).toBe(1101);
    expect(first.alerts + second.alerts).toBe(501);
    expect(await remaining("cnv_conversations", [bot.botId])).toEqual([kept]);
    expect(await remaining("led_leads", [bot.botId])).toEqual([]);
  });

  it("exits 1 naming the step that failed, with the code and counts alone, after purging the other", async () => {
    const bot = await seedBot();
    const [id] = await conversations(bot, monthsAgo(30, "older"));
    await leads(bot, monthsAgo(30, "older"));
    await db().execute(sql.raw("create function cli_test_block() returns trigger language plpgsql as $$ begin raise exception 'secret detail'; end $$"));
    await db().execute(sql.raw("create trigger cli_test_block before delete on cnv_conversations for each row execute function cli_test_block()"));
    try {
      expect(await run([])).toBe(1);
    } finally {
      await db().execute(sql.raw("drop trigger cli_test_block on cnv_conversations"));
      await db().execute(sql.raw("drop function cli_test_block()"));
    }
    expect(err).toBe("purge-now failed: purge_failed step=conversations deleted conversations=0 leads=1 alerts=0\n");
    expect(out + err).not.toContain("secret");
    expect(await remaining("cnv_conversations", [bot.botId])).toEqual([id]);
    expect(await remaining("led_leads", [bot.botId])).toEqual([]);
  });

  it("exits 2 on arguments it does not know, without deleting or repeating them", async () => {
    const bot = await seedBot();
    const [id] = await conversations(bot, monthsAgo(30, "older"));
    // A mistyped --dry-run must never become a real run.
    for (const argv of [["--dryrun"], ["--dry-run=false"], ["someone@example.test"]]) expect(await run(argv)).toBe(2);
    expect(err).toContain("Usage: purge-now [--dry-run]");
    expect(err).not.toContain("someone");
    expect(await remaining("cnv_conversations", [bot.botId])).toEqual([id]);
  });
});
