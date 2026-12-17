import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { getFeedbackSetting, setBotFeedbackEnabled } from "@/cores/bots";
import { closeDb, runMigrations } from "@/platform/db";

import { admin, seedBot, signedIn } from "../../contacts/_test-kit";
import { feedbackAction } from "./feedback-actions";
import BotPage from "./page";

let current: ScopeResult;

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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en", getBrand: async () => ({ name: "BubbleChat", accent: null }) }));
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const post = (enabled: boolean) => {
  const data = new FormData();
  if (enabled) data.set("enabled", "on");
  return data;
};
const settingsTab = async (botId: string) =>
  renderToStaticMarkup(await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "settings" }) }));

describe("feedbackAction", () => {
  it("saves the admin's choice and says so", async () => {
    const { botId } = await seedBot();
    expect(await feedbackAction(botId, {}, post(true))).toEqual({ notice: { tone: "success", text: "Answer feedback saved." } });
    expect(await getFeedbackSetting(admin, botId)).toEqual({ enabled: true });
    expect(await feedbackAction(botId, {}, post(false))).toEqual({ notice: { tone: "success", text: "Answer feedback saved." } });
    expect(await getFeedbackSetting(admin, botId)).toEqual({ enabled: false });
  });

  it("is the admin's alone: a client user gets a 404 and nothing changes, even for its own bot", async () => {
    const { botId, client } = await seedBot();
    await setBotFeedbackEnabled(admin, botId, true);
    current = signedIn(client);
    await expect(feedbackAction(botId, {}, post(false))).rejects.toThrow("not-found");
    current = signedIn(admin);
    expect(await getFeedbackSetting(admin, botId)).toEqual({ enabled: true });
  });
});

describe("the answer feedback card", () => {
  it("is on the admin's Ajustes tab with the bot's stored value", async () => {
    const { botId } = await seedBot();
    const off = await settingsTab(botId);
    expect(off).toContain("Answer feedback");
    expect(off).toMatch(/<input[^>]*name="enabled"[^>]*>/);
    expect(off).not.toMatch(/<input[^>]*name="enabled"[^>]*checked/);
    await setBotFeedbackEnabled(admin, botId, true);
    const on = await settingsTab(botId);
    expect(on).toMatch(/<input[^>]*name="enabled"[^>]*checked/);
  });

  it("is never on a client user's page, which has no Ajustes tab", async () => {
    const { botId, client } = await seedBot();
    current = signedIn(client);
    const html = await settingsTab(botId);
    expect(html).not.toContain("Answer feedback");
    expect(html).not.toContain('name="enabled"');
  });
});
