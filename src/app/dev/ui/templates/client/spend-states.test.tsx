// @vitest-environment happy-dom
// Every state of the Gasto tab renders in both languages, and the marks that keep a figure honest are there:
// a missing infrastructure source is a dash with its reason, never "0,00 €"; a missing exchange rate says so.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SpendTab } from "@/ui/templates/client/SpendTab";

import { noop } from "../../_actions";
import { copy, SPEND_STATES } from "./_copy";
import type { SpendState } from "./_copy";
import { spendSample } from "./_sample";

function render(lang: "es" | "en", state: SpendState): Document {
  const html = renderToStaticMarkup(
    <SpendTab
      texts={copy[lang].spend}
      {...spendSample(lang, state, { retry: "#retry", action: "#", settings: "#settings", hidden: {} })}
      actions={{ reclose: () => noop, savePricing: noop, saveSource: noop }}
    />,
  );
  return new DOMParser().parseFromString(html, "text/html");
}

/** The cells of the breakdown table's row whose first cell starts with `label`. */
function rowOf(doc: Document, label: string): string[] {
  // The first cell of a row is its header (`th`), the rest are `td`.
  const row = [...doc.querySelectorAll("tr")].find((tr) => tr.firstElementChild?.textContent?.startsWith(label));
  return [...(row?.children ?? [])].map((cell) => cell.textContent ?? "");
}

/** The text of the month's breakdown card, the first of the tab. */
const breakdown = (doc: Document) => doc.querySelector("h2")?.closest("section")?.textContent ?? "";

describe("Gasto tab states", () => {
  it.each(SPEND_STATES.flatMap((state) => [["es", state] as const, ["en", state] as const]))("%s %s renders", (lang, state) => {
    const doc = render(lang, state);
    expect(doc.querySelector("h2")).not.toBeNull();
    expect(doc.querySelectorAll("form").length).toBeGreaterThanOrEqual(3);
  });

  it("shows no infrastructure amount, and says why, when the client has no source", () => {
    const doc = render("es", "spend-no-source");
    const [concept, amount] = rowOf(doc, "Infraestructura");
    expect(concept).toContain("Sin fuente de infraestructura: no es un 0");
    // The grey dash, with "Sin dato" for screen readers: no figure.
    expect(amount).toMatch(/^—\D*$/);
  });

  it("keeps a real zero as a zero", () => {
    const doc = render("es", "spend-empty");
    expect(rowOf(doc, "IA a coste")[1]).toMatch(/^0,00\s€$/);
  });

  it("shows neither total nor forecast, nor AI or infrastructure, without an exchange rate; the fee stays", () => {
    const doc = render("es", "spend-no-fx");
    expect(rowOf(doc, "IA a coste")[0]).toContain("Sin tipo de cambio");
    expect(rowOf(doc, "IA a coste")[1]).toMatch(/^—\D*$/);
    expect(rowOf(doc, "Infraestructura")[1]).toMatch(/^—\D*$/);
    expect(rowOf(doc, "Cuota")[1]).toMatch(/^100,00\s€$/);
    expect(rowOf(doc, "Total hasta hoy")[0]).toContain("Sin tipo de cambio");
    expect(rowOf(doc, "Total hasta hoy")[1]).toMatch(/^—\D*$/);
    // The forecast sits in the card's footer, not in the table.
    expect(doc.body.textContent).toMatch(/Previsión a fin de mes—Sin dato/);
  });

  it("forecasts a client with no infrastructure source by the clients list's rule", () => {
    // Ciclos Alameda: 108,41 − (104,36 − 102,68) = 106,73 (the list's rule), not a hand-written figure.
    const doc = render("es", "spend-no-source");
    expect(doc.body.textContent).toMatch(/Previsión a fin de mes106,73\s€/);
  });

  it("offers to recompute closed months and to close a provisional one, with no forecast for a closed one", () => {
    const provisional = render("es", "spend-provisional");
    expect(provisional.body.textContent).toContain("Provisional: se calcula en vivo");
    const closes = [...provisional.querySelectorAll("tr")].filter((tr) => tr.textContent?.includes("de 2026"));
    const nov = closes.find((tr) => tr.textContent?.startsWith("noviembre"));
    expect(nov?.textContent).toContain("Cerrar ahora");
    expect(nov?.textContent).not.toContain("Recalcular");
    const october = closes.find((tr) => tr.textContent?.startsWith("octubre"));
    expect(october?.textContent).toContain("Recalcular");
    expect(october?.textContent).not.toContain("Cerrar ahora");

    // The same action sits on the month's own breakdown, for one the list no longer has.
    expect(breakdown(provisional)).toContain("Cerrar ahora");

    const closed = render("es", "spend-closed");
    expect(breakdown(closed)).not.toContain("Cerrar ahora");
    expect(closed.body.textContent).toContain("Cerrado el 3 dic 2026 · revisión 2");
    expect(closed.body.textContent).not.toContain("Previsión a fin de mes");
  });

  it("points to Ajustes · Railway when Railway is disconnected", () => {
    const doc = render("es", "spend-railway-off");
    expect(doc.querySelector<HTMLAnchorElement>('a[href="#settings"]')?.textContent).toBe("Ajustes · Railway");
    // The chosen option stays enabled, or the select would not send its kind.
    expect(doc.querySelector('option[value="railway"]')?.hasAttribute("disabled")).toBe(false);
  });

  it("disables what another client already holds, with the client's name", () => {
    const doc = render("es", "spend");
    const held = doc.querySelector<HTMLInputElement>('input[value="service:p-shared:citas"]');
    expect(held?.disabled).toBe(true);
    expect(held?.closest("label")?.textContent).toContain("Talleres Orbe (muestra)");
    expect(doc.querySelector<HTMLInputElement>('input[value="project:p-alameda"]')?.checked).toBe(true);
  });
});
