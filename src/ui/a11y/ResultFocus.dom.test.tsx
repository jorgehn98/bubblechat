// @vitest-environment happy-dom
// Where the keyboard goes after the result of a form action.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StatusSlot } from "../feedback/StatusSlot";
import { ResultFocus } from "./ResultFocus";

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
const q = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;

/** A form as the screens build them: `formKey` mounts it again, the message sits outside it. */
function Screen({ result, onLoad, invalid, notice, formKey = 0 }: { result: number; onLoad?: boolean; invalid?: string; notice?: string; formKey?: number }) {
  return (
    <ResultFocus result={result} onLoad={onLoad}>
      <StatusSlot>{notice}</StatusSlot>
      <form key={formKey}>
        <input name="a" aria-invalid={invalid === "a" || undefined} />
        <div hidden>
          <input name="hidden" aria-invalid={invalid !== undefined || undefined} />
        </div>
        <input name="b" aria-invalid={invalid === "b" || undefined} />
        <button type="button">Guardar</button>
      </form>
    </ResultFocus>
  );
}

describe("ResultFocus", () => {
  it("does nothing on the first render, even with a field already marked", async () => {
    await render(<Screen result={0} invalid="b" />);
    expect(document.activeElement).toBe(document.body);
  });

  it("goes to the first field the result marks invalid, past one that cannot be seen", async () => {
    await render(<Screen result={0} />);
    q("button").focus();
    await render(<Screen result={1} invalid="b" />);
    expect(document.activeElement).toBe(q("input[name=b]"));
  });

  it("takes a page that loads already refused, when asked to", async () => {
    await render(<Screen result={1} onLoad invalid="a" />);
    expect(document.activeElement).toBe(q("input[name=a]"));
  });

  it("goes to the message when the form that had the focus was mounted again", async () => {
    await render(<Screen result={0} />);
    q("button").focus();
    await render(<Screen result={1} notice="Guardado" formKey={1} />);
    expect(document.activeElement?.textContent).toBe("Guardado");
  });

  it("takes the focus back from the heading a closing dialog left it on", async () => {
    await render(<Screen result={0} />);
    q("button").dataset.focusRescue = "";
    q("button").focus();
    await render(<Screen result={1} notice="Guardado" />);
    expect(document.activeElement?.textContent).toBe("Guardado");
  });

  it("leaves a focus that is still there", async () => {
    await render(<Screen result={0} />);
    q("button").focus();
    await render(<Screen result={1} notice="Guardado" />);
    expect(document.activeElement).toBe(q("button"));
  });
});
