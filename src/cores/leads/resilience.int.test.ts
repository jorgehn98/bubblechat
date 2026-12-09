import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createAppearance } from "@/cores/appearances";
import type * as bots from "@/cores/bots";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type * as events from "@/platform/events";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { captureLead, defineForm, deliverLead, deliverLeadJob, setWebhook } from ".";

// What the delivery does when what it leans on fails: the event log that cannot be written, and the
// lookups of other cores that throw. The real ones are replaced only to fail on demand.
const failing = vi.hoisted(() => ({ events: false, botName: false }));
vi.mock("@/platform/events", async (importOriginal) => {
  const original = await importOriginal<typeof events>();
  return {
    ...original,
    record: async (...args: Parameters<typeof original.record>) => {
      if (failing.events) throw new Error("events are down");
      return original.record(...args);
    },
  };
});
vi.mock("@/cores/bots", async (importOriginal) => {
  const original = await importOriginal<typeof bots>();
  return {
    ...original,
    botName: async (...args: Parameters<typeof original.botName>) => {
      if (failing.botName) throw Object.assign(new Error("Failed query: select name ... params: Ana"), { code: "08006" });
      return original.botName(...args);
    },
  };
});

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const retryLimit = deliverLeadJob.options.retryLimit;
let answer: (res: ServerResponse) => void | Promise<void> = (res) => void res.writeHead(200).end();
const server = createServer((req, res) => {
  req.resume();
  req.on("end", async () => answer(res));
});

beforeAll(async () => {
  await runMigrations(url);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerJob(deliverLeadJob.name, deliverLead, deliverLeadJob.options);
  await startSender({ url });
});
afterAll(async () => {
  failing.events = false;
  await updateSettings(admin, { internalHosts: null });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await stopWorker({ timeoutMs: 5_000 });
  await closeDb();
});

async function pendingLead() {
  failing.events = false;
  failing.botName = false;
  answer = (res) => void res.writeHead(200).end();
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
  await defineForm(admin, botId, { enabled: true, fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }] });
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
  await setWebhook(admin, botId, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, headers: [], enabled: true });
  await captureLead({ botId, conversationId: (await openSession({ clientId, botId, appearanceId, language: "es" })).conversationId, appearanceId, language: "es", fields: { email: "ana@example.com" } });
  const [lead] = [...(await getDb().execute<{ id: string }>(sql`select id from led_leads where bot_id = ${botId}`))];
  if (!lead) throw new Error("no lead");
  return { clientId, botId, leadId: lead.id };
}
const row = async (id: string) => [...(await getDb().execute<Record<string, unknown>>(sql`select * from led_leads where id = ${id}`))][0];
const deliver = (leadId: string, retryCount = 0) => deliverLead({ leadId }, { retryCount, retryLimit });

describe("leads: a delivery whose bookkeeping fails", () => {
  it("is still marked failed, without throwing, when the event of its failure cannot be written", async () => {
    const { leadId } = await pendingLead();
    answer = (res) => void res.writeHead(400).end();
    failing.events = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await deliver(leadId);
      expect(JSON.stringify(error.mock.calls)).not.toMatch(/ana@example|127\.0\.0\.1|events are down/);
    } finally {
      error.mockRestore();
    }
    expect(await row(leadId)).toMatchObject({ delivery: "failed", last_error_code: "http_400" });
  });

  it("is marked delivered before its slow-delivery event, so a failing event cannot make pg-boss send an accepted revision again", async () => {
    const { leadId } = await pendingLead();
    answer = async (res) => {
      await new Promise((resolve) => setTimeout(resolve, 5_200));
      res.writeHead(200).end();
    };
    failing.events = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await deliver(leadId);
    } finally {
      error.mockRestore();
    }
    expect(await row(leadId)).toMatchObject({ delivery: "delivered", delivered_revision: 1 });
  }, 20_000);
});

describe("leads: a delivery that meets an error of its own", () => {
  it("rethrows it to be retried before the last attempt, leaving the lead pending", async () => {
    const { leadId } = await pendingLead();
    failing.botName = true;
    await expect(deliver(leadId, 0)).rejects.toMatchObject({ code: "08006" });
    expect(await row(leadId)).toMatchObject({ delivery: "pending", last_error_code: null });
  });

  it("closes the lead as failed with internal_error, and its event, on the last attempt, without rethrowing", async () => {
    const { leadId, clientId, botId } = await pendingLead();
    failing.botName = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await deliver(leadId, retryLimit);
      // The code, never the message the driver put the query and its parameters in.
      expect(JSON.stringify(error.mock.calls)).toContain("08006");
      expect(JSON.stringify(error.mock.calls)).not.toMatch(/Ana|select name/);
    } finally {
      error.mockRestore();
    }
    expect(await row(leadId)).toMatchObject({ delivery: "failed", last_error_code: "internal_error" });
    expect((await listEvents({ clientId, limit: 5 })).items.map(({ code, data }) => [code, data])).toEqual([
      ["leads.delivery_failed", { botId, code: "internal_error", attempts: 1 }],
    ]);
  });
});
