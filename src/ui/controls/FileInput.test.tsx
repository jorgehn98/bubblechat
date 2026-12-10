// @vitest-environment happy-dom
// The words around the browser's file field are the panel's, and the chosen name follows the input,
// including when its form is reset (React resets it after an action, with no `change` event).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FileInput } from "./FileInput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = { choose: "Elegir archivo", none: "Ningún archivo elegido" };
let root: Root;
let host: HTMLElement;
/** What the browser would hold in the field: the test stands in for the user and for the form's reset. */
let held: File[] = [];

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  held = [];
  await act(async () => {
    root.render(
      <form>
        <FileInput id="logo" name="logo" texts={texts} aria-describedby="help" />
      </form>,
    );
  });
  Object.defineProperty(input(), "files", { configurable: true, get: () => held });
  // After the component's own listener, as the browser's default action runs after every listener.
  host.querySelector("form")!.addEventListener("reset", () => {
    held = [];
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const input = () => host.querySelector<HTMLInputElement>("input[type=file]")!;
const shown = () => host.querySelector(`#${CSS.escape(input().getAttribute("aria-describedby")!.split(" ")[1]!)}`)?.textContent;
const choose = (files: File[]) =>
  act(async () => {
    held = files;
    input().dispatchEvent(new Event("change", { bubbles: true }));
  });
const reset = () =>
  act(async () => {
    host.querySelector("form")!.reset();
  });

describe("FileInput", () => {
  it("keeps a real file input with the button as its label, and its name linked to it", () => {
    expect(input().name).toBe("logo");
    expect(host.querySelector("label[for=logo]")?.textContent).toBe(texts.choose);
    expect(input().getAttribute("aria-describedby")?.split(" ")[0]).toBe("help");
    expect(shown()).toBe(texts.none);
  });

  it("shows the chosen file's name, and the empty text again once it is cleared", async () => {
    await choose([new File(["x"], "logo-claraluz.png", { type: "image/png" })]);
    expect(shown()).toBe("logo-claraluz.png");
    await choose([]);
    expect(shown()).toBe(texts.none);
  });

  it("goes back to the empty text when the form is reset, with no change event", async () => {
    await choose([new File(["x"], "logo-claraluz.png", { type: "image/png" })]);
    await reset();
    expect(shown()).toBe(texts.none);
  });

  it("announces the name politely", () => {
    expect(host.querySelector("output")?.textContent).toBe(texts.none);
  });
});