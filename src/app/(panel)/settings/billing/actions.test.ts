// The currency and the taxes of the instance are never guessed from a request that does not say them.
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const billing = vi.hoisted(() => ({ setInstanceBilling: vi.fn<Double>() }));
vi.mock("@/cores/billing", () => billing);
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: { kind: "admin", userId: "u" } }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("next/cache", () => ({ refresh: vi.fn<Double>() }));

import { billingSettingsAction } from "./actions";

const valid = { currency: "USD", taxes: "included", openrouterFeePct: "5,5", defaultMonthlyFee: "80", defaultMarginPct: "15" };
const save = (fields: Record<string, string | undefined>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) data.set(name, value);
  return billingSettingsAction({}, data);
};

beforeEach(() => vi.clearAllMocks());

describe("billingSettingsAction", () => {
  it.each([{ currency: undefined }, { currency: "GBP" }, { taxes: undefined }, { taxes: "none" }])("refuses %o and saves nothing", async (over) => {
    expect((await save({ ...valid, ...over })).notice?.tone).toBe("danger");
    expect(billing.setInstanceBilling).not.toHaveBeenCalled();
  });

  it("saves what it is told", async () => {
    await save(valid);
    expect(billing.setInstanceBilling).toHaveBeenCalledWith(expect.anything(), { ...valid, openrouterFeePct: "5.5" });
  });
});
