// The analysis tabs: what they ask each core, the order they keep and what an empty one says.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const analytics = vi.hoisted(() => ({ listAnalyses: vi.fn<Double>(), conversationAnalyses: vi.fn<Double>(), analyticsStatus: vi.fn<Double>() }));
const conversations = vi.hoisted(() => ({ listConversations: vi.fn<Double>() }));
const auth = vi.hoisted(() => ({ scope: {} as { kind: "admin" | "client"; userId: string; clientId?: string } }));

vi.mock("@/cores/analytics", () => ({ ...analytics, ANALYTICS_LIMITS: { windowDays: 7 }, AnalyticsStoreError: class extends Error {} }));
vi.mock("@/cores/conversations", () => ({ ...conversations, ConversationsStoreError: class extends Error {} }));
vi.mock("@/cores/models", () => ({ usageByConversation: async () => new Map() }));
vi.mock("@/cores/bots", () => ({ listBots: async () => ({ items: [], total: 0 }) }));
vi.mock("@/cores/appearances", () => ({ listAppearances: async () => ({ items: [], total: 0 }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("../_auth/access", () => ({ requireScope: async () => ({ scope: auth.scope, account: { name: "Marta" } }) }));
vi.mock("../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: ReactNode }) => children }));

import ConversationsPage from "./page";

const page = async (query: Record<string, string>) =>
  renderToStaticMarkup((await ConversationsPage({ searchParams: Promise.resolve(query) })) as ReactElement);

const analysis = (conversationId: string) => ({ conversationId, intent: "price", resolution: "unresolved", flag: null });
const conversation = (id: string, question: string) => ({ id, botId: "b1", appearanceId: "a1", question, answer: null, messageCount: 2, lastMessageAt: new Date("2026-12-08T09:00:00Z") });

beforeEach(() => {
  vi.clearAllMocks();
  auth.scope = { kind: "admin", userId: "u0" };
  analytics.listAnalyses.mockResolvedValue({ items: [analysis("c2"), analysis("gone"), analysis("c1")], total: 3, nextCursor: null });
  // The conversations core orders by last message, which is not the tab's order.
  conversations.listConversations.mockResolvedValue({ items: [conversation("c1", "Primera"), conversation("c2", "Segunda")], total: 2, nextCursor: null });
  analytics.analyticsStatus.mockResolvedValue({ enabled: true, idleMinutes: 30 });
});

describe("the analysis tabs", () => {
  it("list in the analyses' order with one read of each kind, and drop a conversation deleted meanwhile", async () => {
    const html = await page({ tab: "unresolved", bot: "b1", from: "2026-12-01", to: "2026-12-31", appearance: "a1" });
    expect(html.indexOf("Segunda")).toBeLessThan(html.indexOf("Primera"));
    expect(html).not.toContain("/conversations/gone");
    expect(analytics.listAnalyses.mock.calls).toEqual([
      [auth.scope, { botId: "b1", resolution: "unresolved", from: new Date("2026-12-01T00:00:00Z"), to: new Date("2027-01-01T00:00:00Z"), cursor: undefined, limit: 25 }],
    ]);
    expect(conversations.listConversations.mock.calls).toEqual([[auth.scope, { ids: ["c2", "gone", "c1"], limit: 25 }]]);
    expect(analytics.conversationAnalyses).not.toHaveBeenCalled();
    expect(analytics.analyticsStatus).not.toHaveBeenCalled();
    // No appearance filter here, and the filter form keeps the tab.
    expect(html).not.toContain('name="appearance"');
    expect(html).toContain('name="tab" value="unresolved"');
  });

  it("asks for the flagged ones over the whole history without dates", async () => {
    await page({ tab: "flagged" });
    expect(analytics.listAnalyses.mock.calls[0]?.[1]).toMatchObject({ flagged: true, from: new Date(0), to: new Date("3000-01-01T00:00:00Z") });
  });

  it("says why an empty one is empty: nothing yet, or analysis off, with the settings link for the admin only", async () => {
    analytics.listAnalyses.mockResolvedValue({ items: [], total: 0, nextCursor: null });
    expect(await page({ tab: "flagged" })).toContain("No hay conversaciones marcadas.");
    analytics.analyticsStatus.mockResolvedValue({ enabled: false, idleMinutes: 30 });
    const admin = await page({ tab: "flagged" });
    expect(admin).toContain("está apagado");
    expect(admin).toContain('href="/settings/analytics"');
    auth.scope = { kind: "client", userId: "u1", clientId: "c1" };
    const client = await page({ tab: "flagged" });
    expect(client).toContain("está apagado");
    expect(client).not.toContain("/settings/analytics");
    // No conversations were named, so none were read.
    expect(conversations.listConversations).not.toHaveBeenCalled();
  });
});
