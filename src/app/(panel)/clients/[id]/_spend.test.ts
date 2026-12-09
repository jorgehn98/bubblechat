import { describe, expect, it } from "vitest";

import type { ClientBreakdown } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

import { linksFrom, spendBlock, spendMonth, spendSourceView } from "./_spend";

const m = dictionary("es");
const eur = (amount: string) => `${amount} €`;

const data: ClientBreakdown = {
  clientId: "c",
  month: "2026-11-01",
  status: "closed",
  billable: true,
  currency: "EUR",
  amounts: { fee: "100.00", infra: "6.20", ai: "3.98", commission: "0.22", margin: "2.08", total: "112.48" },
  forecast: null,
  variable: "12.48",
  missing: null,
  feePct: "5.50",
  marginPct: "20.00",
  flags: { estimatedDays: 0, instanceKey: false, noInfraSource: false, defaultFee: false, defaultMargin: false },
  close: { revision: 2, closedAt: new Date("2026-12-03T06:00:00Z"), closedBy: "admin" },
  splits: {
    byBot: [{ key: "faro", amount: "3.50" }, { key: "old", amount: "0.24" }, { key: null, amount: "0.24" }],
    byModel: [{ key: "vendor/model", amount: "3.98" }],
    byPurpose: [{ key: "chat", amount: "3.60" }, { key: "embedding", amount: "0.38" }],
  },
  months: [{ month: "2026-10-01", currency: "USD", total: null, status: "closed", close: { revision: 1, closedAt: new Date("2026-11-03T06:00:00Z"), closedBy: "job" } }],
  freshness: { reconciledThrough: "2026-12-07", railway: null, fx: null },
};

/** The source view of client "c" with the given links; another client holds one service of the same project. */
const source = (links: Array<{ projectId: string; serviceId: string }>) =>
  spendSourceView({
    locale: "es",
    m,
    client: { id: "c", name: "Lumbre" },
    sources: [
      { clientId: "c", kind: "railway", manualAmount: null, manualCurrency: null, links },
      { clientId: "o", kind: "railway", manualAmount: null, manualCurrency: null, links: [{ projectId: "p", serviceId: "web" }] },
    ],
    projects: [{ projectId: "p", name: "prod", deleted: true, services: [{ id: "web", name: "web", deleted: false }], refreshedAt: new Date() }],
    connection: { connected: true, workspaceId: "w", status: "ready", errorCode: null, at: null, through: null },
    clientNames: new Map([["o", "Orbe"]]),
    currency: "EUR",
    now: new Date(),
  });

describe("the Gasto tab's view", () => {
  it("offers the current month and the 12 before, and takes anything else as the current one", () => {
    const { month, picker } = spendMonth("es", "2025-12", "2026-12-08");
    expect(month).toBe("2025-12-01");
    expect(picker.options).toHaveLength(13);
    expect(picker.options.at(-1)?.value).toBe("2025-12");
    for (const value of ["2025-11", "2027-01", "x", undefined]) expect(spendMonth("es", value, "2026-12-08").month).toBe("2026-12-01");
  });

  it("names the bots and purposes of the splits and keeps what cannot be attributed", () => {
    const block = spendBlock({ locale: "es", m, data, botNames: new Map([["faro", "Faro"]]), today: "2026-12-08", now: new Date() });
    expect(block.splits.byBot.rows.map((row) => row.label)).toEqual(["Faro", "Bot eliminado"]);
    expect(block.splits.byBot).toMatchObject({ unattributed: eur("0,24"), total: eur("3,98") });
    expect(block.splits.byPurpose.rows.map((row) => row.label)).toEqual(["Chat", "Embeddings"]);
    expect(block.view.period).toMatchObject({ status: "closed", progress: null, revision: 2 });
    expect(block.closes).toEqual([{ id: "2026-10", label: "octubre de 2026", total: null, status: "closed", closedAt: "3 nov 2026", revision: 1 }]);
  });

  it("reads a Railway source with nothing linked as none, and asks to confirm only when there are links to lose", () => {
    expect(source([])).toMatchObject({ kind: "none", confirmUnlink: false });
    const linked = source([{ projectId: "q", serviceId: "" }]);
    expect(linked).toMatchObject({ kind: "railway", confirmUnlink: true });
    expect(linked.railway.projects[0]).toMatchObject({ name: "prod (eliminado)", services: [{ link: { own: false, clientName: "Orbe" } }] });
  });

  it("reads the ticked boxes and drops anything else", () => {
    expect(linksFrom(["project:p", "service:p:web", "service:p", "junk"])).toEqual([{ projectId: "p" }, { projectId: "p", serviceId: "web" }]);
  });
});
