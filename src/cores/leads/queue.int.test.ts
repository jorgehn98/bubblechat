import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { closeDb, runMigrations } from "@/platform/db";
import { ConflictError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { captureLead, defineForm, getLead, resendLead, setWebhook } from ".";

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await closeDb();
});

// This file never starts the job queue, so sending the delivery job fails.
describe("leads: a delivery that cannot be queued", () => {
  it("keeps the lead and ends it failed with enqueue_failed, logging a code and recording an event", async () => {
    const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
    const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
    const appearanceId = (await createAppearance(admin, botId, { name: "Brand", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
    await defineForm(admin, botId, {
      enabled: true,
      fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }],
    });
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    await setWebhook(admin, botId, { url: "http://127.0.0.1:9/hook", headers: [], enabled: true });

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await captureLead({ botId, conversationId: (await openSession({ clientId, botId, appearanceId, language: "es" })).conversationId, appearanceId, language: "es", fields: { email: "ana@example.com" } })).toEqual({ saved: true, created: true });
      const logged = JSON.stringify(error.mock.calls);
      expect(logged).toContain("could not be queued for delivery: Error");
      expect(logged).not.toMatch(/ana@example\.com|127\.0\.0\.1/);
    } finally {
      error.mockRestore();
    }

    const events = (await listEvents({ clientId, limit: 5 })).items;
    expect(events).toMatchObject([{ code: "leads.delivery_failed", level: "error", data: { botId, code: "enqueue_failed", attempts: 0 } }]);
    const leadId = events[0]?.subjectId ?? "";
    expect(await getLead(admin, leadId)).toMatchObject({ delivery: "failed", email: "ana@example.com", lastErrorCode: "enqueue_failed" });

    // A resend the queue refuses says so, and the lead is failed again.
    const resent = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(resendLead(admin, leadId)).rejects.toThrow(new ConflictError("enqueue_failed"));
    } finally {
      resent.mockRestore();
    }
    expect(await getLead(admin, leadId)).toMatchObject({ delivery: "failed", lastErrorCode: "enqueue_failed" });
  });
});
