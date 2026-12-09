import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";
import { registerJob, startWorker, stopWorker } from "@/platform/jobs";

import { captureLead, defineForm, deliverLead, deliverLeadJob, getLead, listLeads, setWebhook } from ".";

// The real pg-boss worker runs the job, so what the handler is told about its retries is what pg-boss
// really counts: the unit tests of the core pass those numbers by hand.

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const keys: (string | undefined)[] = [];
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  keys.push(req.headers["idempotency-key"] as string | undefined);
  req.resume();
  res.writeHead(503).end();
});

beforeAll(async () => {
  await runMigrations(url);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerJob(deliverLeadJob.name, deliverLead, deliverLeadJob.options);
  await startWorker({ url, db: getDb() });
});

afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await stopWorker({ timeoutMs: 5_000 });
  await closeDb();
});

async function waitFor(condition: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Condition not met within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe("leads: delivery through the pg-boss worker", () => {
  it("retries a webhook that keeps failing six times, then ends the lead failed with its event", { timeout: 90_000 }, async () => {
    const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
    const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
    const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
    await defineForm(admin, botId, { enabled: true, fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }] });
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, botId, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, headers: [], enabled: true });
    await captureLead({ botId, conversationId: (await openSession({ clientId, botId, appearanceId, language: "es" })).conversationId, appearanceId, language: "es", fields: { email: "ana@example.com" } });
    const [lead] = (await listLeads(admin, { botId, limit: 1 })).items;
    if (!lead) throw new Error("no lead");

    // The test does not wait the real 60 s and two hours: the job is due now and its retries are immediate.
    await getDb().execute(sql`
      update pgboss.job set start_after = now(), retry_delay = 0, retry_backoff = false
      where name = ${deliverLeadJob.name} and singleton_key = ${lead.id}`);

    // The job completes only after the handler returned, that is after the lead is marked failed
    // and its event recorded (in that order), so waiting on the lead alone would race the event.
    const jobStates = async () =>
      [...(await getDb().execute<{ state: string }>(sql`select state from pgboss.job where name = ${deliverLeadJob.name} and singleton_key = ${lead.id}`))].map((job) => job.state);
    await waitFor(async () => (await jobStates()).join() === "completed", 80_000);
    expect(keys).toEqual(Array.from({ length: 7 }, () => `${lead.id}:1`));
    expect(await getLead(admin, lead.id)).toMatchObject({ delivery: "failed", attempts: 7, lastErrorCode: "http_503" });
    expect((await listEvents({ clientId, limit: 5 })).items.map(({ code, data }) => [code, data])).toEqual([
      ["leads.delivery_failed", { botId, code: "http_503", attempts: 7 }],
    ]);
    // The last run returned instead of throwing, so pg-boss has nothing left to retry.
    expect(await jobStates()).toEqual(["completed"]);
  });
});
