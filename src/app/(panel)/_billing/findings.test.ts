import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminScope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const anomalies = vi.hoisted(() => ({ spendAnomalies: vi.fn<Double>() }));
const models = vi.hoisted(() => ({ clientAccount: vi.fn<Double>(), botSpendCap: vi.fn<Double>() }));
const bots = vi.hoisted(() => ({ botsOfClients: vi.fn<Double>() }));
vi.mock("./anomalies", () => anomalies);
vi.mock("@/cores/models", () => models);
vi.mock("@/cores/bots", () => ({
  getBot: async (_scope: unknown, id: string) => ({ id, name: id === "faro" ? "Faro" : "Citas" }),
  botsOfClients: bots.botsOfClients,
}));
vi.mock("@/cores/clients", () => ({ getClient: async () => ({ name: "Lumbre Norte" }) }));

import { adminFinding, uncappedFinding } from "./findings";

const scope = { kind: "admin", userId: "u" } as AdminScope;
const row = (botId: string, day: string, spentUsd: string, baselineUsd: string) => ({ botId, clientId: "c", day, spentUsd, baselineUsd, detectedAt: new Date(), updatedAt: new Date() });
const find = (errors = 0) => adminFinding(scope, { locale: "es", m: dictionary("es"), today: "2026-12-08", errors: { count: errors, more: false } });
const uncapped = (ids: string[] = ["own", "shared"]) => uncappedFinding(scope, { locale: "es", m: dictionary("es"), activeClientIds: async () => ids });
const bot = (id: string, status = "active") => ({ id, name: "Mostrador", status });
/** The grouped read: every client has an active bot and a paused one, unless it is "paused". */
const grouped = async (_scope: unknown, input: unknown) =>
  Object.fromEntries(
    (input as { clientIds: string[] }).clientIds.map((id) => [id, { total: 2, items: [bot(`${id}-1`, id === "paused" ? "paused" : "active"), bot(`${id}-2`, "paused")] }]),
  );

beforeEach(() => {
  vi.clearAllMocks();
  anomalies.spendAnomalies.mockResolvedValue([]);
  bots.botsOfClients.mockImplementation(grouped);
  models.clientAccount.mockImplementation(async (_scope: unknown, id: unknown) => ({
    source: String(id).startsWith("own") ? "managed" : "instance",
    status: String(id).startsWith("own") ? "ready" : null,
  }));
  models.botSpendCap.mockResolvedValue({ monthlyUsd: null });
});

describe("the admin's finding that cannot wait", () => {
  it("is today's spend anomaly first, with how many times its average", async () => {
    anomalies.spendAnomalies.mockResolvedValue([
      row("citas", "2026-12-07", "30.000000000000", "1.000000000000"),
      row("faro", "2026-12-08", "4.100000000000", "0.680000000000"),
    ]);
    const finding = await find(3);
    expect(anomalies.spendAnomalies).toHaveBeenCalledWith(scope, { since: "2026-12-07" });
    expect(finding?.kind).toBe("action");
    expect(finding?.props).toMatchObject({ href: "/bots/faro", text: "El bot Faro de Lumbre Norte lleva 4,10\u00a0US$ hoy, 6 veces su media." });
  });

  it("then the errors of the last day, and without either none, with no read per client", async () => {
    expect((await find(3))?.kind).toBe("errors");
    expect(await find()).toBeNull();
    expect(bots.botsOfClients).not.toHaveBeenCalled();
    expect(models.clientAccount).not.toHaveBeenCalled();
  });
});

describe("bots with their own key and no cap", () => {
  it("are the active ones of a client with its own key, whose account is only read if it has an active bot", async () => {
    expect(await uncapped(["own", "shared", "paused"])).toMatchObject({
      href: "/bots/own-1?tab=settings",
      text: "1 bot con clave propia no tiene tope de gasto: Mostrador.",
    });
    expect(models.clientAccount.mock.calls.map((call) => call[1])).toEqual(["own", "shared"]);
    models.botSpendCap.mockResolvedValue({ monthlyUsd: "10.0000" });
    expect(await uncapped()).toBeNull();
  });

  it("are counted as a floor when there are more than it reads, three reads at a time", async () => {
    let flying = 0;
    let most = 0;
    models.botSpendCap.mockImplementation(async () => {
      most = Math.max(most, ++flying);
      await Promise.resolve();
      flying--;
      return { monthlyUsd: null };
    });
    const finding = await uncapped(Array.from({ length: 101 }, (_, i) => `own${i}`));
    expect(finding?.text).toBe("Al menos 100 bots con clave propia no tienen tope de gasto: Mostrador, Mostrador, Mostrador, ….");
    expect(models.botSpendCap).toHaveBeenCalledTimes(100);
    expect(most).toBe(3);
  });
});
