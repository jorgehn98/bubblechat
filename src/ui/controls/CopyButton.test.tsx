// @vitest-environment happy-dom
// Both outcomes of the clipboard are announced, and the button goes back to rest so the next copy is announced too.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { CopyButton } from "./CopyButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("announces a failed and a successful copy, and clears the outcome on blur or after a while", async () => {
  vi.useFakeTimers();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied")).mockResolvedValue();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<CopyButton value="secret" label="Copy" copiedLabel="Copied" failedLabel="Not copied" />));
  const button = host.querySelector("button")!;
  const status = host.querySelector("[role=status]")!;
  const press = () =>
    act(async () => {
      button.focus();
      button.click();
    });

  await press();
  expect([button.textContent, status.textContent]).toEqual(["Copy", "Not copied"]);

  await press();
  expect(write).toHaveBeenLastCalledWith("secret");
  expect([button.textContent, status.textContent]).toEqual(["Copied", "Copied"]);

  await act(async () => button.blur());
  expect([button.textContent, status.textContent]).toEqual(["Copy", ""]);

  await press();
  await act(async () => vi.advanceTimersByTime(5000));
  expect([button.textContent, status.textContent]).toEqual(["Copy", ""]);
});
