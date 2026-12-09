// @vitest-environment happy-dom
// What the editor shows of a secret, and what it says when the host moves. happy-dom stands in for the browser.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import type { ToolEditorValues } from "./_editor";
import { editorLimits, NEW_TOOL } from "./_form";
import type { ToolFormState } from "./actions";
import { WebhookToolScreen } from "./WebhookToolScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("en").tools.editor;
// A configured secret reaches the editor as only its name; the stray value is what a leak would look like.
const saved: ToolEditorValues = {
  ...NEW_TOOL,
  name: "check_stock",
  url: "https://hooks.example.com/stock",
  headers: [{ name: "Authorization", secret: true, value: "leaked-value" } as never, { name: "X-Source", secret: false, value: "bubblechat" }],
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

async function render(initial: ToolEditorValues, action: (previous: ToolFormState, formData: FormData) => Promise<ToolFormState> = async () => ({})) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <WebhookToolScreen
        title="t"
        subtitle="s"
        backHref="/b"
        backLabel="Bot"
        initial={initial}
        limits={editorLimits()}
        texts={texts}
        action={action}
        saved={{ name: "check_stock", exampleInput: "{}", testAction: async () => ({}), deleteAction: () => {} }}
      />,
    );
  });
}

const q = <T extends Element>(selector: string) => {
  const found = host?.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const has = (selector: string) => host?.querySelector(selector) != null;

function type(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
  act(() => element.dispatchEvent(new Event("input", { bubbles: true })));
}

describe("WebhookToolScreen", () => {
  it("never renders a value for a configured secret: it posts keep, and a value field only appears when it is replaced", async () => {
    await render(saved);

    expect(host?.innerHTML).not.toContain("leaked-value");
    expect(has('input[name="headers.0.value"]')).toBe(false);
    expect(q<HTMLInputElement>('input[name="headers.0.keep"]').value).toBe("1");
    expect(q<HTMLInputElement>('input[name="headers.0.secret"]').value).toBe("on");
    expect(host?.textContent).toContain(texts.headers.saved);
    // The plain header's value is shown, as it is not a secret.
    expect(q<HTMLInputElement>('input[name="headers.1.value"]').value).toBe("bubblechat");

    const replace = [...(host?.querySelectorAll("button") ?? [])].find((b) => b.textContent === texts.headers.replace);
    await act(async () => replace?.click());
    const value = q<HTMLInputElement>('input[name="headers.0.value"]');
    expect(value.type).toBe("password");
    expect(value.value).toBe("");
    expect(has('input[name="headers.0.keep"]')).toBe(false);
  });

  it("tells the secrets will be asked again when the host changes, and not when only the path does", async () => {
    await render(saved);
    expect(host?.textContent).not.toContain(texts.request.reentry);

    type(q<HTMLInputElement>('input[name="url"]'), "https://hooks.example.com/other/path");
    expect(host?.textContent).not.toContain(texts.request.reentry);

    type(q<HTMLInputElement>('input[name="url"]'), "https://hooks.example.org/stock");
    expect(host?.textContent).toContain(texts.request.reentry);
  });

  it("shows a secret the host change dropped as a password field to type again, with the refusal under it", async () => {
    const refused: ToolFormState = {
      errors: { "headers.0.value": "You changed the URL's host: type the value again." },
      notice: { tone: "danger", text: "Not saved." },
      values: { ...saved, url: "https://hooks.example.org/stock", headers: [{ name: "Authorization", secret: true, pending: true }] },
    };
    await render(saved, async () => refused);
    await act(async () => q<HTMLFormElement>("form").requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));

    const value = q<HTMLInputElement>('input[name="headers.0.value"]');
    expect(value.type).toBe("password");
    expect(value.value).toBe("");
    expect(q<HTMLInputElement>('input[name="headers.0.secret"]').checked).toBe(true);
    expect(host?.textContent).toContain("type the value again");
  });
});
