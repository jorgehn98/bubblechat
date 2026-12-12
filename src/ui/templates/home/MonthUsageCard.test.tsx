import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dayBarPercent, MonthUsageCard } from "./MonthUsageCard";
import type { MonthUsageData, MonthUsageTexts } from "./MonthUsageCard";

const texts: MonthUsageTexts = {
  title: "Consumo de diciembre",
  estimate: "Estimación",
  total: "Total hasta hoy",
  forecast: "Previsión a fin de mes",
  previous: "Meses anteriores",
  provisional: "Provisional",
  note: "Estimación de consumo, no es una factura. Impuestos no incluidos.",
  noRate: "Sin tipo de cambio",
  noHistory: "Aún no hay histórico para estimar la previsión",
  missing: "Sin dato",
  retry: "Reintentar",
};

const data: MonthUsageData = {
  progress: { day: 8, days: 31, label: "Día 8 de 31", closes: "Fin de mes: 31 de diciembre" },
  total: "104,36 €",
  forecast: "108,41 €",
  previous: [{ id: "2026-11", month: "noviembre", total: "112,48 €", provisional: true }],
};

describe("dayBarPercent", () => {
  it("is the day over the days, to one decimal", () => {
    expect(dayBarPercent(8, 31)).toBe(25.8);
    expect(dayBarPercent(15, 30)).toBe(50);
    expect(dayBarPercent(31, 31)).toBe(100);
  });

  it("holds the bar inside its track and survives nonsense", () => {
    expect(dayBarPercent(40, 31)).toBe(100);
    expect(dayBarPercent(-2, 31)).toBe(0);
    expect(dayBarPercent(5, 0)).toBe(0);
    expect(dayBarPercent(Number.NaN, 31)).toBe(0);
  });
});

describe("MonthUsageCard", () => {
  it("draws the bar from the day and names it for assistive technology", () => {
    const html = renderToStaticMarkup(<MonthUsageCard texts={texts} usage={{ status: "ready", data }} />);
    expect(html).toContain('role="img" aria-label="Día 8 de 31"');
    expect(html).toContain("--bc-progress:25.8%");
  });

  it("marks a previous month that is not closed", () => {
    const html = renderToStaticMarkup(<MonthUsageCard texts={texts} usage={{ status: "ready", data }} />);
    expect(html).toContain("noviembre");
    expect(html).toContain("Provisional");
  });

  it("does not make up a total without an exchange rate", () => {
    const html = renderToStaticMarkup(
      <MonthUsageCard texts={texts} usage={{ status: "ready", data: { ...data, total: null, forecast: null } }} />,
    );
    expect(html).toContain("Sin tipo de cambio");
    expect(html).not.toContain("104,36");
    expect(html).toContain("112,48 €");
  });

  it("says why the forecast is a dash when there is no history yet, and keeps the total", () => {
    const html = renderToStaticMarkup(<MonthUsageCard texts={texts} usage={{ status: "ready", data: { ...data, forecast: null, noHistory: true } }} />);
    expect(html).toContain("Aún no hay histórico para estimar la previsión");
    expect(html).toContain("104,36 €");
    expect(html).not.toContain("Sin tipo de cambio");
    expect(renderToStaticMarkup(<MonthUsageCard texts={texts} usage={{ status: "ready", data }} />)).not.toContain("Aún no hay histórico");
  });

  it("keeps the last good data under the error and offers the retry", () => {
    const html = renderToStaticMarkup(
      <MonthUsageCard texts={texts} usage={{ status: "error", message: "No se pudo actualizar", retryHref: "/retry", last: data }} />,
    );
    expect(html).toContain("No se pudo actualizar");
    expect(html).toContain('href="/retry"');
    expect(html).toContain("104,36 €");
  });
});
