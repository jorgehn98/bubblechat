import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminScope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const anomalies = vi.hoisted(() => ({ spendAnomalies: vi.fn<Double>() }));
const models = vi.hoisted(() => ({ clientAccount: vi.fn<Double>(), botSpendCap: vi.fn<Double>() }));
vi.mock("./anomalies", () => anomalies);
vi.mock("@/cores/models", () => models);
vi.mock("@/cores/bots", () => ({
  getBot: async (_scope: unknown, id: string) => ({ id, name: id === "faro" ? "Faro" : "Citas" }),
  botsOfClients: async (_scope: unknown, { clientIds }: { clientIds: string[] }) =>
    Object.fromEntries(
      clientIds.map((id) => [id, { total: 2, items: [{ id: `${id}-1`, name: "Mostrador", status: "active" }, { id: `${id}-2`, name: "Parado", status: "paused" }] }]),
    ),
}));
vi.mock("@/cores/clients", () => ({ getClient: async () => ({ name: "Lumbre Norte" }) }));

import { adminFinding } from "./findings";

const scope = { kind: "admin", userId: "u" } as AdminScope;
const row = (botId: string, day: string, spentUsd: string, baselineUsd: string) => ({ botId, clientId: "c", day, spentUsd, baselineUsd, detectedAt: new Date(), updatedAt: new Date() });
const find = (errors = 0) =>
  adminFinding(scope, {
    locale: "es",
    m: dictionary("es"),
    today: "2026-12-08",
    errors: { count: errors, more: false },
    activeClientIds: async () => ["own", "shared"],
  });

beforeEach(() => {
  vi.clearAllMocks();
  anomalies.spendAnomalies.mockResolvedValue([]);
  models.clientAccount.mockImplementation(async (_scope: unknown, id: unknown) => ({ source: id === "own" ? "managed" : "instance", status: id === "own" ? "ready" : null }));
  models.botSpendCap.mockResolvedValue({ monthlyUsd: null });
});

describe("the admin's one finding", () => {
  it("is today's spend anomaly first, with how many times its average", async () => {
    anomalies.spendAnomalies.mockResolvedValue([
      row("citas", "2026-12-07", "30.000000000000", "1.000000000000"),
      row("faro", "2026-12-08", "4.100000000000", "0.680000000000"),
    ]);
    const finding = await find(3);
    expect(anomalies.spendAnomalies).toHaveBeenCalledWith(scope, { since: "2026-12-07" });
    expect(finding?.kind).toBe("action");
    expect(finding?.props).toMatchObject({ href: "/bots/faro", text: "El bot Faro de Lumbre Norte lleva 4,10 US$ hoy, 6 veces su media." });
  });

  it("then the errors of the last day", async () => {
    expect((await find(3))?.kind).toBe("errors");
    expect(models.clientAccount).not.toHaveBeenCalled();
  });

  it("and last the active bots that spend on their client's own key with no cap", async () => {
    const finding = await find();
    expect(finding?.props).toMatchObject({ href: "/bots/own-1?tab=settings", text: "1 bot con clave propia no tiene tope de gasto: Mostrador." });
    models.botSpendCap.mockResolvedValue({ monthlyUsd: "10.0000" });
    expect(await find()).toBeNull();
  });
});
