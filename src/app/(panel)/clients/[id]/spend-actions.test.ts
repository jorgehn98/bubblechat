// Saving a client's infrastructure source can delete its Railway links: these are the cases where it must not.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InvalidInputError } from "@/platform/domain";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const infra = vi.hoisted(() => ({ connection: vi.fn<Double>(), linkClient: vi.fn<Double>(), setClientSource: vi.fn<Double>(), sources: vi.fn<Double>(), syncNow: vi.fn<Double>() }));
const billing = vi.hoisted(() => ({ recloseMonth: vi.fn<Double>(), setClientPricing: vi.fn<Double>() }));
vi.mock("@/cores/infra", () => infra);
vi.mock("@/cores/billing", () => billing);
vi.mock("@/cores/clients", () => ({ getClient: async () => ({ id: "c" }) }));
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: { kind: "admin", userId: "u" } }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("next/cache", () => ({ refresh: vi.fn<Double>() }));

import { spendAction } from "./spend-actions";

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(name, one);
  return data;
};
const run = (fields: Record<string, string | string[]>) => spendAction("c", {}, form(fields));
const linked = { clientId: "c", kind: "railway", manualAmount: null, manualCurrency: null, links: [{ projectId: "p", serviceId: "" }] };

beforeEach(() => {
  vi.clearAllMocks();
  infra.sources.mockResolvedValue([linked]);
  infra.connection.mockResolvedValue({ connected: true });
});

describe("the client's infrastructure source", () => {
  it("does not switch away from linked projects without the confirmation", async () => {
    for (const kind of ["manual", "none"]) {
      const state = await run({ intent: "source", kind, manualAmount: "10", manualCurrency: "EUR" });
      expect(state.source?.errors.confirm).toBeDefined();
    }
    expect(infra.setClientSource).not.toHaveBeenCalled();
    await run({ intent: "source", kind: "manual", manualAmount: "10,50", manualCurrency: "EUR", confirmUnlink: "yes" });
    expect(infra.setClientSource).toHaveBeenCalledWith(expect.anything(), { clientId: "c", kind: "manual", manualAmount: "10.50", manualCurrency: "EUR" });
  });

  it("keeps the links while Railway is disconnected and its boxes are not on the screen", async () => {
    infra.connection.mockResolvedValue({ connected: false });
    await run({ intent: "source", kind: "railway" });
    expect(infra.linkClient).not.toHaveBeenCalled();
  });

  it("gives a manual client its amount back when the links are refused", async () => {
    infra.sources.mockResolvedValue([{ clientId: "c", kind: "manual", manualAmount: "12.00", manualCurrency: "USD", links: [] }]);
    infra.linkClient.mockRejectedValue(new InvalidInputError({ "links.0.projectId": "project_taken" }));
    const state = await run({ intent: "source", kind: "railway", links: "project:p" });
    expect(state.source?.errors.links).toBe("Ese proyecto ya está vinculado a otro cliente.");
    expect(infra.setClientSource).toHaveBeenLastCalledWith(expect.anything(), { clientId: "c", kind: "manual", manualAmount: "12.00", manualCurrency: "USD" });
  });
});

describe("the other Gasto commands", () => {
  it("saves an empty price field as the instance default", async () => {
    await run({ intent: "pricing", monthlyFee: " ", marginPct: "12,5" });
    expect(billing.setClientPricing).toHaveBeenCalledWith(expect.anything(), { clientId: "c", monthlyFee: null, marginPct: "12.5" });
  });

  it("says when a month could not be closed again for lack of a rate", async () => {
    billing.recloseMonth.mockResolvedValue({ status: "no_rate" });
    const state = await run({ intent: "reclose", month: "2026-11" });
    expect(billing.recloseMonth).toHaveBeenCalledWith(expect.anything(), { clientId: "c", month: "2026-11-01" });
    expect(state.notice?.tone).toBe("danger");
    expect(state.notice?.text).toContain("noviembre de 2026");
  });
});
