// @vitest-environment happy-dom
// The test panel of a server with several tools: an answer is about the tool that was called, so choosing
// another one clears it. happy-dom stands in for the browser.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { ToolTestPanel } from "@/ui/templates/tools/ToolTestPanel";
import type { ToolTestState } from "@/ui/templates/tools/ToolTestPanel";

import { dictionary } from "@/platform/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = { ...dictionary("es").tools.mcp.editor.screen.test };
const selector = {
  label: t.tool,
  tools: [
    { remoteName: "one", label: "alameda_one", example: '{"a":1}' },
    { remoteName: "two", label: "alameda_two", example: '{"b":2}' },
  ],
};
const answer = async (): Promise<ToolTestState> => ({ result: { ok: true, duration: "5 ms", preview: "pong" } });

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const q = <T extends Element>(selectorText: string) => {
  const found = host?.querySelector<T>(selectorText);
  if (!found) throw new Error(`no ${selectorText}`);
  return found;
};

describe("ToolTestPanel with a tool selector", () => {
  it("clears the answer when another tool is chosen, puts its example in the input, and shows the next answer", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<ToolTestPanel texts={t} example={selector.tools[0]!.example} action={answer} selector={selector} />));

    const form = q<HTMLFormElement>("form");
    await act(async () => form.requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));
    expect(host.textContent).toContain("pong");

    const select = q<HTMLSelectElement>('select[name="remoteName"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, "two");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).not.toContain("pong");
    expect(q<HTMLTextAreaElement>('textarea[name="input"]').value).toBe('{"b":2}');

    await act(async () => form.requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));
    expect(host.textContent).toContain("pong");
    // React resets a form after its action: the select must not go back to the first tool.
    expect(select.value).toBe("two");
    expect(q<HTMLTextAreaElement>('textarea[name="input"]').value).toBe('{"b":2}');
  });
});
