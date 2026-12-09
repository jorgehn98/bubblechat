// @vitest-environment happy-dom
// The words around the browser's file field are the panel's, and the chosen name follows the input,
// including when a script clears it after a save.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FileInput } from "./FileInput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = { choose: "Elegir archivo", none: "Ningún archivo elegido" };
let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<FileInput id="logo" name="logo" texts={texts} aria-describedby="help" />);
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
    Object.defineProperty(input(), "files", { configurable: true, value: files });
    input().dispatchEvent(new Event("change", { bubbles: true }));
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
});