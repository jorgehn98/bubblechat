import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createAppearance, updateAppearance } from "@/cores/appearances";
import { createBot, setAdminStatus } from "@/cores/bots";
import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { checkBudget } from "@/cores/models";
import type * as Models from "@/cores/models";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { publicStatus } from ".";

// The spend caps are not under test here, so the budget answer is the only thing simulated: everything else is real.
vi.mock("@/cores/models", async (importOriginal) => ({ ...(await importOriginal<typeof Models>()), checkBudget: vi.fn<typeof Models.checkBudget>() }));

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  vi.mocked(checkBudget).mockReset().mockResolvedValue({ allowed: true });
});

const text = {
  es: { statusPaused: "En pausa por reformas.", statusUnavailable: "No estamos.", statusLimit: "Demasiado uso." },
  en: { statusPaused: "Paused for refurbishment.", statusUnavailable: "We are away.", statusLimit: "Too much traffic." },
};

async function seed() {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const { id: appearanceId } = await createAppearance(admin, botId, {
    name: "Acme",
    domains: ["acme.example"],
    accent: "#5b5bd6",
    theme: "auto",
    position: "right",
    texts: text,
  });
  return { clientId, botId, appearanceId };
}

describe("publicStatus", () => {
  it("is active, with no message, for an active client and bot under budget", async () => {
    const { appearanceId, clientId, botId } = await seed();
    expect(await publicStatus({ appearanceId, language: "es" })).toEqual({ state: "active" });
    expect(checkBudget).toHaveBeenCalledWith({ clientId, botId });
  });

  it("is paused, with the appearance's text in the visitor's language, when the bot is paused", async () => {
    const { appearanceId, botId } = await seed();
    await setAdminStatus(admin, botId, "paused");
    expect(await publicStatus({ appearanceId, language: "es" })).toEqual({ state: "paused", message: text.es.statusPaused });
    expect(await publicStatus({ appearanceId, language: "en-GB" })).toEqual({ state: "paused", message: text.en.statusPaused });
    await setAdminStatus(admin, botId, "active");
    expect(await publicStatus({ appearanceId, language: "es" })).toEqual({ state: "active" });
  });

  it("is unavailable when the client is archived, and active again once restored", async () => {
    const { appearanceId, clientId } = await seed();
    await archiveClient(admin, clientId);
    expect(await publicStatus({ appearanceId, language: "en" })).toEqual({ state: "unavailable", message: text.en.statusUnavailable });
    await restoreClient(admin, clientId);
    expect(await publicStatus({ appearanceId, language: "en" })).toEqual({ state: "active" });
  });

  it("is limit_reached when the budget is not allowed", async () => {
    const { appearanceId } = await seed();
    vi.mocked(checkBudget).mockResolvedValue({ allowed: false });
    expect(await publicStatus({ appearanceId, language: "en" })).toEqual({ state: "limit_reached", message: text.en.statusLimit });
  });

  it("answers an unknown or malformed appearance as unavailable, with the default text of the closest language", async () => {
    const es = await publicStatus({ appearanceId: randomUUID(), language: "es" });
    expect(es.state).toBe("unavailable");
    expect(es.message).toMatch(/no está disponible/);
    expect(await publicStatus({ appearanceId: "not-a-uuid", language: "en-US" })).toEqual({
      state: "unavailable",
      message: "The assistant is not available right now. Please try again in a few minutes.",
    });
    expect((await publicStatus({ appearanceId: randomUUID(), language: "fr" })).message).toBe(es.message);
    expect(checkBudget).not.toHaveBeenCalled();
  });

  it("says only that the assistant is unavailable, never why, for an archived client or an unknown appearance", async () => {
    const { appearanceId, clientId } = await seed();
    await archiveClient(admin, clientId);
    const archived = await publicStatus({ appearanceId, language: "en" });
    const unknown = await publicStatus({ appearanceId: randomUUID(), language: "en" });
    for (const status of [archived, unknown]) {
      expect(status.state).toBe("unavailable");
      expect(Object.keys(status).toSorted()).toEqual(["message", "state"]);
      expect(status.message).not.toMatch(/archiv|client|exist|unknown|paus/i);
    }
  });

  describe("precedence", () => {
    it("an archived client wins over a paused bot and an exhausted budget", async () => {
      const { appearanceId, clientId, botId } = await seed();
      await setAdminStatus(admin, botId, "paused");
      await archiveClient(admin, clientId);
      vi.mocked(checkBudget).mockResolvedValue({ allowed: false });
      expect((await publicStatus({ appearanceId, language: "es" })).state).toBe("unavailable");
      expect(checkBudget).not.toHaveBeenCalled();
    });

    it("a paused bot wins over an exhausted budget, whose check is not even made", async () => {
      const { appearanceId, botId } = await seed();
      await setAdminStatus(admin, botId, "paused");
      vi.mocked(checkBudget).mockResolvedValue({ allowed: false });
      expect((await publicStatus({ appearanceId, language: "es" })).state).toBe("paused");
      expect(checkBudget).not.toHaveBeenCalled();
    });
  });

  it("falls back to the default text when the appearance's own is empty", async () => {
    const { appearanceId, botId } = await seed();
    await updateAppearance(admin, appearanceId, { texts: { es: { statusPaused: "  " } } });
    await setAdminStatus(admin, botId, "paused");
    expect(await publicStatus({ appearanceId, language: "es" })).toEqual({
      state: "paused",
      message: "El asistente está en pausa en este momento. Inténtalo más tarde.",
    });
  });
});
