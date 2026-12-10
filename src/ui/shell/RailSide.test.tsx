// @vitest-environment happy-dom
// Escape dismisses a rail tooltip (`data-tip-off` is what hides it) without moving focus, until focus moves on.
// The pointer half of the rule is not here: happy-dom never matches `:hover`.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { RailSide } from "./RailSide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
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
it("makes the scope block a tab stop in the tablet band only, and follows the band when the window changes", async () => {
  // A controllable MediaQueryList for the band RailSide asks about.
  const listeners = new Set<() => void>();
  const band = { matches: false, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) };
  vi.stubGlobal("matchMedia", () => band);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root?.render(
      <RailSide>
        <div aria-label="Instance, Administration" data-rail-focus="" />
      </RailSide>,
    ),
  );
  const scope = host.querySelector("[data-rail-focus]")!;
  expect(scope.hasAttribute("tabindex")).toBe(false);

  band.matches = true;
  act(() => listeners.forEach((f) => f()));
  expect(scope.getAttribute("tabindex")).toBe("0");

  band.matches = false;
  act(() => listeners.forEach((f) => f()));
  expect(scope.hasAttribute("tabindex")).toBe(false);
});
