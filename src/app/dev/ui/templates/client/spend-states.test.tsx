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
  const row = [...doc.querySelectorAll("tr")].find((tr) => tr.querySelector("td")?.textContent?.startsWith(label));
  return [...(row?.querySelectorAll("td") ?? [])].map((td) => td.textContent ?? "");
}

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

  it("does not invent AI or infrastructure without an exchange rate", () => {
    const doc = render("es", "spend-no-fx");
    expect(rowOf(doc, "IA a coste")[0]).toContain("Sin tipo de cambio");
    expect(rowOf(doc, "IA a coste")[1]).toMatch(/^—\D*$/);
    expect(doc.body.textContent).toContain("Incompleto");
  });

  it("offers the recompute only for closed months, and no forecast for them", () => {
    const provisional = render("es", "spend-provisional");
    expect(provisional.body.textContent).toContain("Provisional: se calcula en vivo");
    const closes = [...provisional.querySelectorAll("tr")].filter((tr) => tr.textContent?.includes("de 2026"));
    const nov = closes.find((tr) => tr.textContent?.startsWith("noviembre"));
    expect(nov?.textContent).not.toContain("Recalcular");
    expect(closes.find((tr) => tr.textContent?.startsWith("octubre"))?.textContent).toContain("Recalcular");

    const closed = render("es", "spend-closed");
    expect(closed.body.textContent).toContain("Cerrado el 3 dic 2026 · revisión 2");
    expect(closed.body.textContent).not.toContain("Previsión a fin de mes");
  });

  it("points to Ajustes · Railway when Railway is disconnected", () => {
    const doc = render("es", "spend-railway-off");
    expect(doc.querySelector<HTMLAnchorElement>('a[href="#settings"]')?.textContent).toBe("Ajustes · Railway");
    expect(doc.querySelector('option[value="railway"]')?.hasAttribute("disabled")).toBe(true);
  });

  it("disables what another client already holds, with the client's name", () => {
    const doc = render("es", "spend");
    const held = doc.querySelector<HTMLInputElement>('input[value="service:p-shared:citas"]');
    expect(held?.disabled).toBe(true);
    expect(held?.closest("label")?.textContent).toContain("Talleres Orbe (muestra)");
    expect(doc.querySelector<HTMLInputElement>('input[value="project:p-lumbre"]')?.checked).toBe(true);
  });
});
