// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StatusSlot } from "./StatusSlot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const status = () => host.querySelector("[role=status]")!;

describe("StatusSlot", () => {
  it("has its status region before there is anything to say, and says it there", async () => {
    await render(<StatusSlot />);
    const region = status();
    expect(region.textContent).toBe("");
    await render(<StatusSlot>Guardado</StatusSlot>);
    expect(status()).toBe(region);
    expect(region.textContent).toBe("Guardado");
  });

  it("raises a danger message as an alert, outside the polite region so it is not read twice", async () => {
    await render(<StatusSlot tone="danger">No se ha guardado</StatusSlot>);
    expect(host.querySelector("[role=alert]")?.textContent).toBe("No se ha guardado");
    expect(status().textContent).toBe("");
  });

  it("takes the focus when its focus key changes, and only then", async () => {
    await render(<StatusSlot />);
    expect(document.activeElement).toBe(document.body);
    await render(<StatusSlot focusKey="secret-1">Contraseña temporal: secret-1</StatusSlot>);
    expect(document.activeElement).toBe(status());
    (document.activeElement as HTMLElement).blur();
    await render(<StatusSlot focusKey="secret-1">Contraseña temporal: secret-1</StatusSlot>);
    expect(document.activeElement).toBe(document.body);
  });
});
