// @vitest-environment happy-dom
// The accent warning follows what is being typed, not only the saved colour.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

import { AccentField } from "@/ui/templates/settings/AccentField";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("warns while the typed accent is near the error red", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(<AccentField label="Acento" warning="Se parece al rojo" name="accent" defaultValue="#0891b2" />));
  const input = el.querySelector("input")!;
  // React tracks the value through the element's own setter, so a plain assignment would go unnoticed.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const type = (value: string) =>
    act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  expect(el.textContent).not.toContain("Se parece al rojo");
  await type("#e11d48");
  expect(el.textContent).toContain("Se parece al rojo");
  await type("#0891b2");
  expect(el.textContent).not.toContain("Se parece al rojo");

  act(() => root.unmount());
  el.remove();
});

it("warns on load about a saved accent near the error red", async () => {
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => root.render(<AccentField label="Acento" warning="Se parece al rojo" name="accent" defaultValue="#e11d48" />));
  expect(el.textContent).toContain("Se parece al rojo");
  act(() => root.unmount());
});
