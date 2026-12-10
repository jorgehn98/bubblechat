// @vitest-environment happy-dom
// The select says the month the page shows, also when React reuses the picker for another one.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

import { MonthPicker } from "@/ui/templates/MonthPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const options = [
  { value: "2026-12", label: "Diciembre" },
  { value: "2026-11", label: "Noviembre" },
];

it("follows the month of the page", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const show = (value: string) => act(async () => root.render(<MonthPicker value={value} options={options} texts={{ month: "Mes", apply: "Ver" }} />));

  await show("2026-11");
  expect(el.querySelector("select")!.value).toBe("2026-11");
  // The tab link drops `?month`: the same picker, now of the current month.
  await show("2026-12");
  expect(el.querySelector("select")!.value).toBe("2026-12");
});
