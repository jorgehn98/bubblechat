// The money view of the clients page: the sample must agree with the canonical December figures (ADR 0013), and the
// template's optional `billing` must leave the plain list as it was.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import type { ClientsListTemplateProps } from "@/ui/templates/clients/ClientsListTemplate";

import { billingFor, moneyById } from "./_billing-sample";
import type { BillingState } from "./_billing-sample";
import { copy } from "./_copy";
import { clientRows } from "./_sample";

const c = copy.es;
const nbsp = (s: string) => s.replaceAll(" ", "\u00a0");

function props(state: BillingState | undefined): ClientsListTemplateProps {
  const money = state === undefined ? {} : moneyById("es", state);
  return {
    texts: { ...c.list, noResults: "" },
    subtitle: "",
    newClientHref: "/new",
    rows: clientRows("es", (p) => p).filter((r) => r.status === "active").map((r) => ({ ...r, money: money[r.id] })),
    hasClients: true,
    filters: { action: "/", statusTabs: [], clearHref: "/" },
    billing: state === undefined ? undefined : billingFor("es", state, { retry: "/retry", settings: "/settings" }),
  };
}

describe("clients money view", () => {
  it("agrees with the canonical December figures", () => {
    const html = renderToStaticMarkup(<ClientsListTemplate {...props("billing")} />);
    // Row totals so far and the total row, from the reference table of the money sample (not recomputed here).
    for (const amount of ["104,36", "61,09", "87,05", "127,28", "379,78", "402,41", "360,00", "15,82", "3,49"]) {
      expect(html).toContain(nbsp(amount + " €"));
    }
  });

  it("says the formula with the commission factor and the freshness of each source", () => {
    const html = renderToStaticMarkup(<ClientsListTemplate {...props("billing")} />);
    expect(html).toContain("IA × 1,055");
    expect(html).toContain("OpenRouter cuadrado hasta el 7 dic");
    expect(html).toContain("Railway leído hace 12 min");
    expect(html).toContain("BCE");
  });

  it("does not make up totals without an exchange rate", () => {
    const html = renderToStaticMarkup(<ClientsListTemplate {...props("billing-no-rate")} />);
    expect(html).not.toContain(nbsp("379,78 €"));
    expect(html).toContain("Sin tipo de cambio");
  });

  it("shows a missing infrastructure source as a dash, never a 0", () => {
    const html = renderToStaticMarkup(<ClientsListTemplate {...props("billing-marks")} />);
    expect(html).toContain("Sin fuente de infraestructura");
    // Talleres Orbe has no source: its infra cell is the dash, not "0,00 €", and its total leaves infra out.
    expect(html).not.toContain(nbsp("127,28 €"));
  });

  it("keeps the plain list as it was when there is no billing", () => {
    const html = renderToStaticMarkup(<ClientsListTemplate {...props(undefined)} />);
    expect(html).not.toContain("Hasta hoy");
    expect(html).toContain(c.list.columns.users);
  });
});

const empty = (query?: string) => renderToStaticMarkup(<ClientsListTemplate {...props(undefined)} rows={[]} filters={{ action: "/", statusTabs: [], query, clearHref: "/clear" }} />);

describe("clients list with no rows", () => {
  it("offers to clear the search only when there is one", () => {
    expect(empty("zz")).toContain('href="/clear"');
    expect(empty()).not.toContain('href="/clear"');
  });
});
