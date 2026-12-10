// @vitest-environment happy-dom
// «Guardando…» is announced by a status region that exists before the button starts loading and stays out of its name.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";

import { Button } from "./Button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

it("says the loading label in a status region of its own, beside the button, only while loading", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const render = (loading: boolean) =>
    act(async () =>
      root!.render(
        <Button loading={loading} loadingLabel="Saving…">
          Save
        </Button>,
      ),
    );

  await render(false);
  const status = host.querySelector("[role=status]")!;
  expect(status.textContent).toBe("");
  expect(status.closest("button")).toBeNull();

  await render(true);
  expect(host.querySelector("[role=status]")).toBe(status);
  expect(status.textContent).toBe("Saving…");

  await render(false);
  expect(status.textContent).toBe("");
});
