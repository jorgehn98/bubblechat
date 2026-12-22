// @vitest-environment happy-dom
// Pressing Enter in the cap field submits the form with its first submit button: that must be the save, never
// the removal of the cap.
import { act } from "react";
import { createRoot } from "react-dom/client";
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

/** What a browser does on Enter in the field: click the form's first submit button, or nothing if it is disabled. */
const pressEnter = (form: HTMLFormElement) =>
  act(async () => {
    const first = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (first !== null && !first.disabled) first.click();
  });

describe("SpendCard while a save is on its way", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  it("does nothing on a second Enter: the cap is saved once and never removed", async () => {
    const sent: string[] = [];
    let answer!: () => void;
    const save = async (data: FormData) => {
      sent.push(`save ${String(data.get("monthlyUsd"))}`);
      await new Promise<void>((resolve) => (answer = resolve));
    };
    const remove = async () => void sent.push("remove");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<SpendCard {...spendView("es", m, spendStates["spend-ok"])} save={save} remove={remove} texts={t} />));
    const form = host.querySelector("form")!;
    const removal = [...form.querySelectorAll("button")].find((button) => button.textContent === t.remove)!;
    form.querySelector<HTMLInputElement>("input[name=monthlyUsd]")!.value = "20";

    await pressEnter(form);
    await pressEnter(form);
    expect(sent).toEqual(["save 20"]);
    // Still a submit button, so that it is the one Enter finds, and disabled, so that it does nothing.
    expect([removal.type, removal.disabled]).toEqual(["submit", true]);

    await act(async () => answer());
    expect(sent).toEqual(["save 20"]);
    expect(removal.disabled).toBe(false);
    await act(async () => root.unmount());
    host.remove();
  });
});
