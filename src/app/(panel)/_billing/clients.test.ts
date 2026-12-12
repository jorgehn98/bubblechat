import { describe, expect, it, vi } from "vitest";

import type { Breakdown, ClientMonth } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

vi.mock("@/cores/conversations", () => ({ ConversationsStoreError: class extends Error {}, countConversations: vi.fn<Double>() }));

import { clientsMoneyView, type ClientsMoneyInput } from "./clients";

const eur = (amount: string) => `${amount} €`;

const month = (clientId: string, over: Partial<ClientMonth> = {}): ClientMonth => ({
  clientId,
  status: "open",
  billable: true,
  currency: "EUR",
  amounts: { fee: "100.00", infra: "1.40", ai: "2.11", commission: "0.12", margin: "0.73", total: "104.36" },
  forecast: "108.41",
  variable: "4.36",
  missing: null,
  feePct: "5.50",
  marginPct: "20.00",
  flags: { estimatedDays: 1, instanceKey: false, noInfraSource: false, defaultFee: false, defaultMargin: false },
  close: null,
  ...over,
});

const breakdown = (clients: ClientMonth[], over: Partial<Breakdown> = {}): Breakdown => ({
  month: "2026-12-01",
  currency: "EUR",
  clients,
  // Deliberately not the sum of the rows: the page shows what `billing` says and adds up nothing.
  totals: { fee: "900.00", infra: "9.00", ai: "8.00", commission: "7.00", margin: "6.00", total: "930.00", forecast: "950.00", variable: "30.00", cost: "17.00" },
  excluded: 0,
  notBilled: 0,
  freshness: { reconciledThrough: "2026-12-07", railway: null, fx: { day: "2026-12-07", usdPerEur: "1.0832" } },
  ...over,
});

const view = (over: Partial<ClientsMoneyInput> = {}) =>
  clientsMoneyView({
    locale: "es",
    m: dictionary("es"),
    today: "2026-12-08",
    now: new Date("2026-12-08T10:00:00Z"),
    breakdown: breakdown([month("a"), month("b")]),
    feePct: "5.50",
    conversations: { a: 16, b: 4, other: 99 },
    botCounts: { a: 1, b: 2 },
    listed: ["a", "b"],
    archived: [],
    railwayInUse: false,
    ...over,
  });

describe("clients money view", () => {
  it("takes the strip and the total row from the breakdown's totals", () => {
    const { billing, moneyOf, subtitle } = view();
    expect(billing.total).toMatchObject({ fee: eur("900,00"), today: eur("930,00"), forecast: eur("950,00"), bots: "3", conversations: "20" });
    expect(billing.total?.label).toBeUndefined();
    expect(billing.kpis.items.map((item) => item.value)).toEqual([eur("930,00"), eur("950,00"), eur("17,00"), "20"]);
    expect(billing.kpis.items[0]?.delta).toBe(`Cuotas ${eur("900,00")} + uso con margen ${eur("30,00")}`);
    expect(billing.commission).toBe("1,055");
    expect(moneyOf("a")).toMatchObject({ today: eur("104,36"), margin: "20 %", errors: null, marks: ["unreconciled"] });
    expect(subtitle).toBe("2 clientes y 3 bots · diciembre de 2026, día 8 de 31");
    expect(billing.freshness.at(-1)).toContain("Fuente: BCE");
    // Today alone being unreconciled is the normal state: no banner.
    expect(billing.notices).toEqual([]);
  });

  it("says the total is of every billed client when the list does not show them all", () => {
    expect(view({ listed: ["a"] }).billing.total?.label).toBe("Total de los 2 clientes facturados este mes");
  });

  it("leaves the infrastructure of the total row as a dash when no client has a source", () => {
    const none = (id: string) =>
      month(id, { amounts: { fee: "100.00", infra: null, ai: "2.11", commission: "0.12", margin: "0.45", total: "102.68" }, flags: { estimatedDays: 0, instanceKey: false, noInfraSource: true, defaultFee: false, defaultMargin: false } });
    expect(view({ breakdown: breakdown([none("a"), none("b")]) }).billing.total?.infra).toBeNull();
    expect(view({ breakdown: breakdown([none("a"), month("b")]) }).billing.total?.infra).toBe(eur("9,00"));
  });

  it("marks a month Railway does not cover, with a notice that leads to its settings", () => {
    const uncovered = month("a", { status: "provisional", forecast: null, missing: "infra_uncovered", amounts: { fee: "100.00", infra: null, ai: "2.11", commission: "0.12", margin: null, total: null } });
    const connected = breakdown([uncovered], { freshness: { reconciledThrough: null, railway: { at: null, status: "ready", errorCode: null }, fx: null } });
    const { billing, moneyOf } = view({ breakdown: connected, railwayInUse: true });
    expect(moneyOf("a").marks).toContain("infra-uncovered");
    expect(billing.notices).toContainEqual(expect.objectContaining({ action: { label: "Ver Ajustes · Railway", href: "/settings/railway" } }));
    // Disconnected, one notice is enough.
    expect(view({ breakdown: breakdown([uncovered]), railwayInUse: true }).billing.notices).toHaveLength(1);
  });

  it("never passes an unknown cost off as 0", () => {
    const noSource = month("a", { amounts: { fee: "100.00", infra: null, ai: "2.11", commission: "0.12", margin: "0.45", total: "102.68" }, flags: { estimatedDays: 0, instanceKey: true, noInfraSource: true, defaultFee: false, defaultMargin: false } });
    const noRate = month("b", { missing: "no_rate", forecast: null, amounts: { fee: "100.00", infra: null, ai: null, commission: null, margin: null, total: null } });
    const { moneyOf, billing } = view({ breakdown: breakdown([noSource, noRate]) });
    expect(moneyOf("a")).toMatchObject({ infra: null, marks: ["no-source", "instance-key"] });
    expect(moneyOf("b")).toMatchObject({ fee: eur("100,00"), ai: null, today: null, forecast: null });
    // A client the month does not bill has no figure at all.
    expect(moneyOf("gone")).toMatchObject({ fee: null, today: null, margin: null, marks: [] });
    expect(billing.notices?.map((notice) => notice.action?.href)).toEqual(["/settings/billing"]);
  });

  it("speaks of missing data only where a figure is missing", () => {
    const flags = { estimatedDays: 0, instanceKey: false, noInfraSource: true, defaultFee: false, defaultMargin: false };
    // The reason is the forecast's alone: its dash is marked, and no notice says the totals are gone.
    const forecastOnly = month("a", { missing: "no_rate", forecast: null, flags: { ...flags, noInfraSource: false } });
    // Today's source says "none", but the figure is there.
    const frozen = month("b", { flags });
    const { moneyOf, billing } = view({ breakdown: breakdown([forecastOnly, frozen]) });
    expect(moneyOf("a").marks).toEqual(["no-rate"]);
    expect(moneyOf("b").marks).toEqual([]);
    expect(billing.notices).toEqual([]);
  });

  it("marks the forecast of a client too new to have one, without a notice", () => {
    const fresh = month("a", { forecast: null, missing: "no_history" });
    const { moneyOf, billing } = view({ breakdown: breakdown([fresh, month("b")]) });
    expect(moneyOf("a")).toMatchObject({ today: eur("104,36"), forecast: null, marks: ["no-history", "unreconciled"] });
    expect(moneyOf("b").marks).toEqual(["unreconciled"]);
    expect(billing.notices).toEqual([]);
  });

  it("marks an archived client, billed this month or not", () => {
    const { moneyOf } = view({ listed: ["a", "gone"], archived: ["a", "gone"] });
    expect(moneyOf("a").marks).toEqual(["archived", "unreconciled"]);
    expect(moneyOf("gone").marks).toEqual(["archived"]);
  });

  it("warns of a Railway that is off only when a client depends on it, and of a failed read of it", () => {
    expect(view({ railwayInUse: true }).billing.notices?.[0]?.action?.href).toBe("/settings/railway");
    const failed = breakdown([month("a", { flags: { estimatedDays: 3, instanceKey: false, noInfraSource: false, defaultFee: false, defaultMargin: false } })], {
      freshness: { reconciledThrough: "2026-12-05", railway: { at: new Date("2026-12-08T09:48:00Z"), status: "failed", errorCode: "http_401" }, fx: null },
    });
    const texts = view({ breakdown: failed }).billing.notices?.map((notice) => notice.text) ?? [];
    expect(texts[0]).toContain("Railway rechazó el token");
    expect(texts[1]).toContain("Faltan hasta 3 días");
  });

  it("keeps the screen with a retry and dashes when the breakdown cannot be read", () => {
    const { billing, moneyOf, subtitle } = view({ breakdown: null });
    expect(billing.notices).toEqual([{ tone: "danger", text: "No se han podido leer los importes del mes.", action: { label: "Reintentar", href: "/clients" } }]);
    expect(billing.total).toBeNull();
    expect(billing.kpis.items.map((item) => item.value)).toEqual(["—", "—", "—", "—"]);
    expect(moneyOf("a").today).toBeNull();
    expect(subtitle).toBeNull();
  });
});
