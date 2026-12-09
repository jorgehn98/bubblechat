// @vitest-environment happy-dom
// Pressing Enter in the cap field submits the form with its first submit button: that must be the save, never
// the removal of the cap.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { spendView } from "@/app/(panel)/bots/[id]/_spend";
import { dictionary } from "@/platform/i18n";
import { SpendCard } from "@/ui/templates/bot/SpendCard";

import { noop } from "../../_actions";
import { spendStates } from "./_sample";

const m = dictionary("es");
const t = m.bots.settings.spend;

function submits(key: keyof typeof spendStates): string[] {
  const html = renderToStaticMarkup(
    <SpendCard {...spendView("es", m, spendStates[key])} save={noop} remove={noop} texts={t} />,
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("form button[type=submit]")].map((b) => b.textContent ?? "");
}

describe("SpendCard submit buttons", () => {
  it("puts Guardar first in the form, ahead of Quitar el tope", () => {
    const buttons = submits("spend-ok");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain(t.save);
    expect(buttons[1]).toContain(t.remove);
  });

  it("has only Guardar when there is no cap to remove", () => {
    const buttons = submits("spend-none");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain(t.save);
  });
});
