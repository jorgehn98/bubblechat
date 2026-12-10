// A client user gets from the analytics settings what a missing route answers, from the page and from its action.
import { describe, expect, it, vi } from "vitest";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const analytics = vi.hoisted(() => ({ analyticsSettings: vi.fn<Double>(), setAnalyticsSettings: vi.fn<Double>() }));
vi.mock("@/cores/analytics", () => analytics);
vi.mock("@/cores/models", () => ({ MODELS_CATALOGUE_URL: "https://example.com" }));
// The real guard runs: only who is asking is replaced.
vi.mock("@/cores/access", () => ({
  getScope: async () => ({ status: "ok", scope: { kind: "client", userId: "u1", clientId: "c1" }, account: { name: "Marta" } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: () => null }));

import { analyticsSettingsAction } from "./actions";
import AnalyticsSettingsPage from "./page";

describe("the analytics settings", () => {
  it("do not exist for a client user", async () => {
    await expect(AnalyticsSettingsPage()).rejects.toThrow("not found");
    const form = new FormData();
    form.append("model", "vendor/model");
    form.append("idleMinutes", "45");
    await expect(analyticsSettingsAction({}, form)).rejects.toThrow("not found");
    for (const core of Object.values(analytics)) expect(core).not.toHaveBeenCalled();
  });
});
