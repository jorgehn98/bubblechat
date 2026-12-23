// @vitest-environment happy-dom
// The switcher says the bot the page shows, also when React reuses the header for another one.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

import { ContentHeader } from "./ContentHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const options = [
  { value: "a", label: "Bot A" },
  { value: "b", label: "Bot B" },
];

it("follows the bot of the page", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const show = (value: string) =>
    act(async () => root.render(<ContentHeader title="Conocimiento" bots={{ label: "Bot", name: "bot", options, value, action: "/knowledge", submitLabel: "Ver" }} />));

  await show("b");
  expect(el.querySelector("select")!.value).toBe("b");
  // The menu's link drops `?bot`: the same header, now of the first bot.
  await show("a");
  expect(el.querySelector("select")!.value).toBe("a");
});
