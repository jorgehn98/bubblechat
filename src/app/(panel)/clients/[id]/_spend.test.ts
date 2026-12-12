import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ClientBreakdown, ClientPricing, InstanceBilling } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";
import { SpendBreakdown } from "@/ui/templates/client/SpendBreakdown";

import { linksFrom, spendBlock, spendMonth, spendPricingView, spendSourceView } from "./_spend";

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
  months: [{ month: "2026-10-01", currency: "USD", total: null, status: "closed", close: { revision: 1, closedAt: new Date("2026-11-03T06:00:00Z"), closedBy: "job" }, missing: null }],
  freshness: { reconciledThrough: "2026-12-07", railway: null, fx: null },
};

/** The source view of client "c" with the given links; another client holds one service of the same project. */
const source = (links: Array<{ projectId: string; serviceId: string }>) =>
  spendSourceView({
    locale: "es",
    m,
    client: { id: "c", name: "Alameda" },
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

const view = (over: Partial<ClientBreakdown>) =>
  spendBlock({ locale: "es", m, data: { ...data, ...over }, botNames: new Map(), today: "2026-12-08", now: new Date() }).view;
/** Flags as the client stands today. */
const live = { estimatedDays: 3, instanceKey: true, noInfraSource: true, defaultFee: true, defaultMargin: true };

describe("the Gasto tab's view", () => {
  it("offers the current month and the 12 before, and takes anything else as the current one", () => {
    const { month, picker } = spendMonth("es", "2025-12", "2026-12-08");
    expect(month).toBe("2025-12-01");
    expect(picker.options).toHaveLength(13);
    expect(picker.options.at(-1)?.value).toBe("2025-12");
    for (const value of ["2025-11", "2027-01", "x", undefined]) expect(spendMonth("es", value, "2026-12-08").month).toBe("2026-12-01");
  });

  it("marks a month Railway never read, and does not offer to close it", () => {
    const amounts = { ...data.amounts, infra: null, margin: null, total: null };
    const month = view({ status: "provisional", close: null, missing: "infra_uncovered", amounts });
    expect(month.flags.uncovered).toBe(true);
    expect(month.closeNow).toBeNull();
    // Nor does the card promise that the close of day 3 will save it.
    const html = renderToStaticMarkup(createElement(SpendBreakdown, { texts: m.spend.breakdown, monthLabel: "noviembre", block: { status: "ready", view: month } }));
    expect(html).toContain(m.spend.breakdown.provisionalUncovered.split(".")[0]);
    expect(html).not.toContain(m.spend.breakdown.provisionalNote);
  });

  it("warns on the price form only while the month before is not closed", () => {
    const pricing = { monthlyFee: null, marginPct: null } as ClientPricing;
    const instance = { currency: "EUR", defaultMonthlyFee: "100.00", defaultMarginPct: "0.00" } as InstanceBilling;
    const open = { month: "2026-11-01", currency: "EUR" as const, total: "1.00", status: "provisional" as const, close: null, missing: null };
    expect(spendPricingView("es", pricing, instance, [open, ...data.months]).unclosed).toEqual({ month: "noviembre de 2026", uncovered: false });
    const uncovered = { ...open, total: null, missing: "infra_uncovered" as const };
    expect(spendPricingView("es", pricing, instance, [uncovered]).unclosed).toMatchObject({ uncovered: true });
    // Nor is it offered to be closed from the list of months.
    expect(spendBlock({ locale: "es", m, data: { ...data, months: [uncovered] }, botNames: new Map(), today: "2026-12-08", now: new Date() }).closes[0]?.uncovered).toBe(true);
    expect(spendPricingView("es", pricing, instance, data.months).unclosed).toBeNull();
    // The inputs hold the figure as the language writes it.
    expect(spendPricingView("es", { monthlyFee: "49.00", marginPct: "5.50" } as ClientPricing, instance, [])).toMatchObject({ fee: { value: "49,00" }, margin: { value: "5,50" } });
  });

  it("names the bots and purposes of the splits and keeps what cannot be attributed", () => {
    const block = spendBlock({ locale: "es", m, data, botNames: new Map([["faro", "Faro"]]), today: "2026-12-08", now: new Date() });
    expect(block.splits.byBot.rows.map((row) => row.label)).toEqual(["Faro", "Bot eliminado"]);
    expect(block.splits.byBot).toMatchObject({ unattributed: eur("0,24"), total: eur("3,98") });
    expect(block.splits.byPurpose.rows.map((row) => row.label)).toEqual(["Chat", "Embeddings"]);
    expect(block.view.period).toMatchObject({ status: "closed", progress: null, revision: 2 });
    expect(block.closes).toEqual([{ id: "2026-10", label: "octubre de 2026", total: null, status: "closed", closedAt: "3 nov 2026", revision: 1, uncovered: false }]);
  });

  it("shows a closed month as its photo, with no note about how the client stands today", () => {
    const closed = view({ flags: live });
    expect(closed.lines).toEqual({ fee: eur("100,00"), infra: eur("6,20"), ai: eur("3,98"), commission: eur("0,22"), margin: eur("2,08") });
    expect(closed.flags).toEqual({ estimatedDays: 0, instanceKey: false, noInfraSource: false, noFx: false, uncovered: false, unpriced: false, noHistory: false, defaultFee: false });
    // The one thing the photo says of the source: it had none.
    expect(view({ amounts: { ...data.amounts, infra: null } }).flags.noInfraSource).toBe(true);
  });

  it("notes a missing rate or price only on a month whose figure is missing", () => {
    const open = { status: "open", close: null, flags: { ...live, noInfraSource: false } } as const;
    for (const missing of ["no_rate", "infra_unpriced"] as const) {
      expect(view({ ...open, missing }).flags).toMatchObject({ noFx: false, unpriced: false });
    }
    const unknown = { ...data.amounts, infra: null, total: null };
    expect(view({ ...open, missing: "no_rate", amounts: unknown }).flags).toMatchObject({ noFx: true, unpriced: false });
    expect(view({ ...open, missing: "infra_unpriced", amounts: unknown }).flags).toMatchObject({ noFx: false, unpriced: true });
  });

  it("says a new client's forecast has no history yet, beside its dash", () => {
    const fresh = view({ status: "open", close: null, forecast: null, missing: "no_history" });
    expect(fresh.flags).toMatchObject({ noHistory: true, noFx: false, uncovered: false, unpriced: false });
    const html = renderToStaticMarkup(createElement(SpendBreakdown, { texts: m.spend.breakdown, monthLabel: "diciembre", block: { status: "ready", view: fresh } }));
    expect(html).toContain(m.spend.breakdown.notes.noHistory);
    expect(html).toContain(eur("112,48"));
    expect(view({ status: "open", close: null, forecast: "150.00" }).flags.noHistory).toBe(false);
  });

  it.each(["open", "provisional"] as const)("says an %s month is not billed instead of its status and forecast, and shows costs but no charge", (status) => {
    const month = view({ status, close: null, billable: false, forecast: "150.00" });
    expect(month.forecast).toBeNull();
    const html = renderToStaticMarkup(createElement(SpendBreakdown, { texts: m.spend.breakdown, monthLabel: "noviembre", block: { status: "ready", view: month } }));
    expect(html).toContain("Este mes no se factura a este cliente");
    for (const text of ["En curso", "Provisional", "Previsión a fin de mes", "Estimación de consumo"]) expect(html).not.toContain(text);
    // What it cost stays; the fee, the margin and the total are owed by nobody.
    expect(month.lines).toMatchObject({ fee: null, margin: null, ai: eur("3,98") });
    expect(month.total).toBeNull();
    expect(html).not.toContain(eur("112,48"));
  });

  it("offers to close by hand only an ended month the client is billed that was never closed", () => {
    const unclosed = { close: null } as const;
    expect(view({ ...unclosed, month: "2026-08-01", status: "provisional", billable: true }).closeNow).toBe("2026-08");
    expect(view({ ...unclosed, status: "provisional", billable: false }).closeNow).toBeNull();
    expect(view({ ...unclosed, status: "open", billable: true }).closeNow).toBeNull();
    expect(view({ status: "closed", billable: true }).closeNow).toBeNull();
  });

  it("reads a Railway source with nothing linked as none, and asks to confirm only when there are links to lose", () => {
    expect(source([])).toMatchObject({ kind: "none", confirmUnlink: false });
    const linked = source([{ projectId: "p", serviceId: "other" }]);
    expect(linked).toMatchObject({ kind: "railway", confirmUnlink: true });
    expect(linked.railway.projects[0]).toMatchObject({ name: "prod (eliminado)", services: [{ link: { own: false, clientName: "Orbe" } }, { link: { own: true } }] });
  });

  it("keeps what Railway no longer lists as the client's own ticked boxes", () => {
    const { projects } = source([
      { projectId: "gone", serviceId: "" },
      { projectId: "p", serviceId: "old" },
    ]).railway;
    expect(projects[0]?.services.at(-1)).toEqual({ id: "old", name: "old (eliminado)", link: { own: true, clientName: "Alameda" } });
    expect(projects[1]).toEqual({ id: "gone", name: "gone (eliminado)", link: { own: true, clientName: "Alameda" }, services: [] });
  });

  it("reads the ticked boxes and drops anything else", () => {
    expect(linksFrom(["project:p", "service:p:web", "service:p", "junk"])).toEqual([{ projectId: "p" }, { projectId: "p", serviceId: "web" }]);
  });
});
