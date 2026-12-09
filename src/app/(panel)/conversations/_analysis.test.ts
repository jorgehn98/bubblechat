// The transcript's analysis block: what each state says, the model's text kept plain, and a failed read that
// only costs the block.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dictionary } from "@/platform/i18n";
import type { Scope } from "@/platform/domain";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const analytics = vi.hoisted(() => ({ conversationAnalyses: vi.fn<Double>(), analyticsSettings: vi.fn<Double>() }));
vi.mock("@/cores/analytics", () => analytics);

import { transcriptAnalysis } from "./_analysis";

const admin: Scope = { kind: "admin", userId: "u0" };
const client: Scope = { kind: "client", userId: "u1", clientId: "c1" };
const read = (scope: Scope, locale: "es" | "en" = "es") => transcriptAnalysis(scope, "v1", locale, dictionary(locale).conversations.analysis);

beforeEach(() => {
  vi.clearAllMocks();
  analytics.conversationAnalyses.mockResolvedValue([]);
  analytics.analyticsSettings.mockResolvedValue({ model: "vendor/model", idleMinutes: 45 });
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

  it("is pending until analysed, and off for the admin while there is no model", async () => {
    expect((await read(admin)).block?.view).toEqual({ state: "pending", minutes: "45" });
    analytics.analyticsSettings.mockResolvedValue({ model: null, idleMinutes: 45 });
    expect((await read(admin)).block).toMatchObject({ view: { state: "off" }, settingsHref: "/settings/analytics" });
  });

  it("is pending for a client user, who cannot read the settings", async () => {
    const { block } = await read(client);
    expect(block?.view.state).toBe("pending");
    expect(block?.texts.pending).toBe("Todavía no está analizada: se analiza cuando lleva un rato sin mensajes.");
    expect(analytics.analyticsSettings).not.toHaveBeenCalled();
  });

  it.each(["conversationAnalyses", "analyticsSettings"] as const)("goes without the block when %s fails, logging only the code", async (name) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    analytics[name].mockRejectedValue(Object.assign(new Error("a visitor's text"), { code: "08006" }));
    expect((await read(admin)).block).toBeUndefined();
    expect(log.mock.calls.flat().join(" ")).toContain("08006");
    expect(log.mock.calls.flat().join(" ")).not.toContain("visitor");
    log.mockRestore();
  });
});
