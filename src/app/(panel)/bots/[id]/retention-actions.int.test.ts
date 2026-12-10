import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { retentionFor } from "@/cores/conversations";
import { getForm } from "@/cores/leads";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { admin, seedBot, signedIn } from "../../contacts/_test-kit";
import { retentionAction } from "./retention-actions";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const post = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const run = (botId: string, fields: Record<string, string>) => retentionAction(botId, {}, post(fields));
const contactMonths = async (botId: string) => (await getForm(admin, botId)).retentionMonths;

/** `count` conversations of the bot whose last message is `months` months old. */
async function oldConversations(clientId: string, botId: string, months: number, count: number) {
  await getDb().execute(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
    select ${clientId}, ${botId}, 'app_retention', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      now() - make_interval(months => ${months}, days => 1), now() - make_interval(months => ${months}) + interval '12 hours', now() - make_interval(months => ${months})
    from generate_series(1, ${count})`);
}

/** `count` leads of the bot created `months` months ago. */
async function oldLeads(clientId: string, botId: string, months: number, count: number) {
  await getDb().execute(sql`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
    select ${botId}, ${clientId}, gen_random_uuid(), gen_random_uuid(), 'es', jsonb_build_object('email', 'a' || n || '@example.test'), 'a' || n || '@example.test',
      now() - make_interval(months => ${months})
    from generate_series(1, ${count}) n`);
}

describe("retentionAction", () => {
  it("saves a period that is raised or kept at once, for each kind on its own", async () => {
    const { botId } = await seedBot();
    expect(await run(botId, { kind: "conversations", months: "18" })).toEqual({ kind: "conversations", notice: { tone: "success", text: "Conservación de las conversaciones guardada." } });
    expect(await retentionFor(admin, botId)).toBe(18);
    expect(await contactMonths(botId)).toBe(24);
    expect((await run(botId, { kind: "contacts", months: "24" })).notice?.tone).toBe("success");
    expect((await run(botId, { kind: "contacts", months: "36" })).notice?.tone).toBe("success");
    expect(await contactMonths(botId)).toBe(36);
    expect(await retentionFor(admin, botId)).toBe(18);
  });

  it("asks before lowering conversations, with the number the next purge would delete, and saves only once confirmed", async () => {
    const { clientId, botId } = await seedBot();
    await oldConversations(clientId, botId, 8, 2);
    await oldConversations(clientId, botId, 2, 3);

    const asked = await run(botId, { kind: "conversations", months: "6" });
    expect(asked).toEqual({
      kind: "conversations",
      typed: "6",
      confirm: { months: 6, text: "Bajarlo a 6 meses borrará 2 conversaciones en la próxima purga diaria. No se puede deshacer." },
    });
    // Nothing was saved by asking, and a different confirmed number does not count.
    expect(await retentionFor(admin, botId)).toBe(12);
    expect((await run(botId, { kind: "conversations", months: "6", confirmed: "3" })).confirm).toBeDefined();
    expect(await retentionFor(admin, botId)).toBe(12);

    expect((await run(botId, { kind: "conversations", months: "6", confirmed: "6" })).notice?.tone).toBe("success");
    expect(await retentionFor(admin, botId)).toBe(6);
  });

  it("asks before lowering contacts with their own count, and cancelling leaves the period as it was", async () => {
    const { clientId, botId } = await seedBot();
    await oldLeads(clientId, botId, 30, 1);
    await oldLeads(clientId, botId, 10, 4);

    expect((await run(botId, { kind: "contacts", months: "12" })).confirm?.text).toBe(
      "Bajarlo a 12 meses borrará 1 contacto en la próxima purga diaria. No se puede deshacer.",
    );
    expect((await run(botId, { kind: "contacts", months: "1" })).confirm?.text).toBe(
      "Bajarlo a 1 mes borrará 5 contactos en la próxima purga diaria. No se puede deshacer.",
    );
    expect(await run(botId, { kind: "contacts", months: "12", intent: "cancel" })).toEqual({});
    expect(await contactMonths(botId)).toBe(24);
    // The conversations' period did not move with it.
    expect(await retentionFor(admin, botId)).toBe(12);
  });

  it("saves a lower period at once when the next purge would delete nothing with it", async () => {
    const { clientId, botId } = await seedBot();
    await oldConversations(clientId, botId, 2, 3);
    await oldLeads(clientId, botId, 10, 4);

    expect((await run(botId, { kind: "conversations", months: "6" })).notice?.tone).toBe("success");
    expect((await run(botId, { kind: "contacts", months: "12" })).notice?.tone).toBe("success");
    expect(await retentionFor(admin, botId)).toBe(6);
    expect(await contactMonths(botId)).toBe(12);
  });

  it("asks too for what only expires before the next daily purge, and not for what expires later", async () => {
    const { clientId, botId } = await seedBot();
    // Twelve months old in twelve hours, and in three days.
    const soon = sql`now() - make_interval(months => 12) + interval '12 hours'`;
    const later = sql`now() - make_interval(months => 12) + interval '3 days'`;
    const conversation = (at: typeof soon) => getDb().execute(sql`
      insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
      values (${clientId}, ${botId}, 'app_retention', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es', ${at}, now(), ${at})`);
    const lead = (at: typeof soon) => getDb().execute(sql`
      insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
      values (${botId}, ${clientId}, gen_random_uuid(), gen_random_uuid(), 'es', '{"email":"a@example.test"}', 'a@example.test', ${at})`);
    await run(botId, { kind: "conversations", months: "24" });
    await conversation(later);
    await lead(later);
    for (const kind of ["conversations", "contacts"]) {
      expect((await run(botId, { kind, months: "12" })).notice?.tone).toBe("success");
      await run(botId, { kind, months: "24" });
    }
    await conversation(soon);
    await lead(soon);

    expect((await run(botId, { kind: "conversations", months: "12" })).confirm?.text).toContain("borrará 1 conversación ");
    expect((await run(botId, { kind: "contacts", months: "12" })).confirm?.text).toContain("borrará 1 contacto ");
    expect(await retentionFor(admin, botId)).toBe(24);
    expect(await contactMonths(botId)).toBe(24);
  });

  it("refuses an empty, non-numeric or out-of-range value with its own text, and changes nothing", async () => {
    const { botId } = await seedBot();
    const errors = [];
    for (const months of ["", "abc", "1.5", "0", "121", "-3"]) errors.push((await run(botId, { kind: "conversations", months })).error);
    expect(errors).toEqual([
      "Rellena este campo.",
      "Escribe un número entero de meses.",
      "Escribe un número entero de meses.",
      "Como mínimo, 1 mes.",
      "Como máximo, 120 meses (10 años).",
      "Escribe un número entero de meses.",
    ]);
    expect(await retentionFor(admin, botId)).toBe(12);
    expect(await run(botId, { kind: "nothing", months: "3" })).toEqual({});
  });

  it("answers a client user with the 404 of an admin page and changes nothing, and a bot that does not exist with a notice", async () => {
    const { client, botId } = await seedBot();
    current = signedIn(client);
    await expect(run(botId, { kind: "conversations", months: "24" })).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(run(botId, { kind: "conversations", months: "24" })).rejects.toThrow("redirect:/login");
    current = signedIn(admin);
    expect(await retentionFor(admin, botId)).toBe(12);
    expect((await run(randomUUID(), { kind: "conversations", months: "24" })).notice).toEqual({ tone: "danger", text: "Ya no existe o no tienes acceso." });
  });
});
