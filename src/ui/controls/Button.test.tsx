// @vitest-environment happy-dom
// «Guardando…» is announced by a status region that exists before the button starts loading and stays out of its name.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";

import { SubmitButton } from "../templates/SubmitButton";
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

it("sends its form once when Enter is pressed again while it is being sent", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  let sent = 0;
  let answer!: () => void;
  const action = () => {
    sent += 1;
    return new Promise<void>((resolve) => (answer = resolve));
  };
  await act(async () =>
    root!.render(
      <form action={action}>
        <input name="name" />
        <SubmitButton pendingLabel="Creating…">Create</SubmitButton>
      </form>,
    ),
  );
  const form = host.querySelector("form")!;
  // What a browser does on Enter in the only text field: click the first submit button or, when there is none, send the form as it is.
  const pressEnter = () =>
    act(async () => {
      const submit = form.querySelector<HTMLButtonElement>("button[type=submit]");
      if (submit === null) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      else if (!submit.disabled) submit.click();
    });

  await pressEnter();
  await pressEnter();
  expect(sent).toBe(1);
  await act(async () => answer());
  expect(sent).toBe(1);

  await pressEnter();
  expect(sent).toBe(2);
  await act(async () => answer());
});
