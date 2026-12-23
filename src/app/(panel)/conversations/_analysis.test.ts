// The transcript's analysis block: what each state says, the model's text kept plain, and a failed read that
// only costs the block.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dictionary } from "@/platform/i18n";
import type { Scope } from "@/platform/domain";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const analytics = vi.hoisted(() => ({ conversationAnalyses: vi.fn<Double>(), analyticsStatus: vi.fn<Double>() }));
vi.mock("@/cores/analytics", () => ({ ...analytics, ANALYTICS_LIMITS: { windowDays: 7 } }));

import { transcriptAnalysis } from "./_analysis";

const admin: Scope = { kind: "admin", userId: "u0" };
const client: Scope = { kind: "client", userId: "u1", clientId: "c1" };
const now = new Date("2026-12-09T12:00:00Z");
const recent = { id: "v1", lastMessageAt: new Date("2026-12-08T10:00:00Z"), answered: true, test: false };
const read = (scope: Scope, locale: "es" | "en" = "es", subject = recent) =>
  transcriptAnalysis(scope, subject, locale, dictionary(locale).conversations.analysis, now);

beforeEach(() => {
  vi.clearAllMocks();
  analytics.conversationAnalyses.mockResolvedValue([]);
  analytics.analyticsStatus.mockResolvedValue({ enabled: true, idleMinutes: 45 });
});

describe("a conversation's analysis", () => {
  it("is in the panel's language, with the model's text stripped of invisible characters and repeats", async () => {
    analytics.conversationAnalyses.mockResolvedValue([
      {
        conversationId: "v1",
        analyzedAt: new Date("2026-12-08T10:00:00Z"),
        summaryEs: "Preguntó \u202Epor el precio.",
        summaryEn: "Asked \u202Efor the price.",
        intent: "price",
        topics: ["precio", "pre\u200Bcio", "[link](https://evil.example)"],
        sentiment: "negative",
        resolution: "unclear",
        unanswered: [],
        flag: null,
      },
    ]);
    const { resolution, block } = await read(admin, "en");
    expect(resolution).toBe("unclear");
    expect(block?.view).toMatchObject({
      state: "done",
      summary: "Asked for the price.",
      intent: "Price",
      sentiment: "Negative",
      resolution: "Unclear",
      // Markdown stays as the characters it is: the card paints text.
      topics: ["precio", "[link](https://evil.example)"],
    });
    expect(block?.view).not.toHaveProperty("flag");
    expect((await read(client)).block?.view).toMatchObject({ summary: "Preguntó por el precio.", intent: "Precio" });
  });

  it("is pending until analysed, and off while there is no model, with the settings link for the admin only", async () => {
    for (const scope of [admin, client]) expect((await read(scope)).block?.view).toEqual({ state: "pending", minutes: "45" });
    analytics.analyticsStatus.mockResolvedValue({ enabled: false, idleMinutes: 45 });
    expect((await read(admin)).block).toMatchObject({ view: { state: "off" }, settingsHref: "/settings/analytics" });
    const { block } = await read(client);
    expect(block?.view).toEqual({ state: "off" });
    expect(block).not.toHaveProperty("settingsHref");
  });

  it("promises nothing of a conversation the job will not take: quiet for more than the window, or unanswered", async () => {
    const edge = new Date("2026-12-02T12:00:00Z");
    expect((await read(client, "es", { ...recent, lastMessageAt: edge })).block?.view.state).toBe("pending");
    expect((await read(client, "es", { ...recent, lastMessageAt: new Date(edge.getTime() - 1) })).block).toBeUndefined();
    expect((await read(client, "es", { ...recent, answered: false })).block).toBeUndefined();
  });

  it("says nothing of a test conversation, which is never analysed, with the analysis on or off", async () => {
    for (const enabled of [true, false]) {
      analytics.analyticsStatus.mockResolvedValue({ enabled, idleMinutes: 45 });
      for (const scope of [admin, client]) expect((await read(scope, "es", { ...recent, test: true })).block).toBeUndefined();
    }
  });

  it.each(["conversationAnalyses", "analyticsStatus"] as const)("goes without the block when %s fails, logging only the code", async (name) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    analytics[name].mockRejectedValue(Object.assign(new Error("a visitor's text"), { code: "08006" }));
    expect((await read(admin)).block).toBeUndefined();
    expect(log.mock.calls.flat().join(" ")).toContain("08006");
    expect(log.mock.calls.flat().join(" ")).not.toContain("visitor");
    log.mockRestore();
  });
});
