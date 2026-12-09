// @vitest-environment happy-dom
// Escape dismisses a rail tooltip (`data-tip-off` is what hides it) without moving focus, until focus moves on.
// The pointer half of the rule is not here: happy-dom never matches `:hover`.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";

import { RailSide } from "./RailSide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

it("dismisses the focused link's tooltip on Escape and keeps focus there; other links keep theirs", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root?.render(
      <RailSide>
        <a href="#one" data-tip="">
          One
        </a>
        <a href="#two" data-tip="">
          Two
        </a>
      </RailSide>,
    ),
  );
  const [one, two] = [...host.querySelectorAll("a")];
  const dismissed = () => [one!.hasAttribute("data-tip-off"), two!.hasAttribute("data-tip-off")];

  one!.focus();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(dismissed()).toEqual([true, false]);
  expect(document.activeElement).toBe(one);

  two!.focus();
  expect(dismissed()).toEqual([false, false]);
});