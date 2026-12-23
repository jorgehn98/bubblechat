// @vitest-environment happy-dom
// What the editor shows of a secret, and what it says when the host moves. happy-dom stands in for the browser.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import type { ToolTestState } from "@/ui/templates/tools/ToolTestPanel";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";
import type { WebhookFormState } from "@/ui/templates/tools/WebhookEditorTemplate";
import type { ToolEditorValues } from "@/ui/templates/tools/webhook-editor";

import { limits, newTool } from "./_sample";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("en").tools.editor;
// A configured secret reaches the editor as only its name; the stray value is what a leak would look like.
const saved: ToolEditorValues = {
  ...newTool,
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

const noTest = async (): Promise<ToolTestState> => ({});

async function render(
  initial: ToolEditorValues,
  action: (previous: WebhookFormState, formData: FormData) => Promise<WebhookFormState> = async () => ({}),
  testAction: (previous: ToolTestState, formData: FormData) => Promise<ToolTestState> = noTest,
  exampleInput = "{}",
  savedUrl?: string,
) {
  if (host === undefined || !host.isConnected) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(
      <WebhookEditorTemplate
        title="t"
        subtitle="s"
        backHref="/b"
        backLabel="Bot"
        initial={initial}
        savedUrl={savedUrl}
        limits={limits}
        texts={texts}
        action={action}
        saved={{ name: "check_stock", exampleInput, testAction, deleteAction: () => {} }}
      />,
    );
  });
}

const q = <T extends Element>(selector: string) => {
  const found = host?.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const marked = () => [...(host?.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]') ?? [])].map((input) => input.value);
const remove = (template: string, name: string) => act(async () => q<HTMLElement>(`[aria-label="${template.replace("{name}", name)}"]`).click());
const has = (selector: string) => host?.querySelector(selector) != null;

function type(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
  act(() => element.dispatchEvent(new Event("input", { bubbles: true })));
}

describe("WebhookEditorTemplate", () => {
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

  it("warns from the start when the URL it opens with is on another host than the one the secrets were saved for, and not on the same one", async () => {
    await render({ ...saved, url: "https://hooks.example.org/stock" }, undefined, undefined, "{}", "https://hooks.example.com/stock");
    expect(host?.textContent).toContain(texts.request.reentry);

    // A new mount: the origin the secrets belong to is read once, when the editor opens.
    act(() => root?.unmount());
    host?.remove();
    await render({ ...saved, url: "https://hooks.example.com/other/path" }, undefined, undefined, "{}", "https://hooks.example.com/stock");
    expect(host?.textContent).not.toContain(texts.request.reentry);
  });

  it("shows a secret the host change dropped as a password field to type again, with the refusal under it", async () => {
    const refused: WebhookFormState = {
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

  it("keeps each refusal with its row when another one is removed, and takes it away with its own", async () => {
    const refused: WebhookFormState = {
      errors: { "headers.1.name": "bad header", "context.1.key": "bad key" },
      notice: { tone: "danger", text: "Not saved." },
      values: {
        ...saved,
        headers: ["X-One", "Host", "X-Three"].map((name) => ({ name, secret: false, value: "v" })),
        context: ["one", "Bad Key", "three"].map((key) => ({ key, source: newTool.context[0]?.source ?? "conversation_id" })),
      },
    };
    await render(saved, async () => refused);
    await act(async () => q<HTMLFormElement>("form").requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));
    expect(marked()).toEqual(["Host", "Bad Key"]);

    await remove(texts.headers.remove, "X-One");
    await remove(texts.context.remove, "one");
    expect(marked()).toEqual(["Host", "Bad Key"]);

    await remove(texts.headers.remove, "Host");
    await remove(texts.context.remove, "Bad Key");
    expect(marked()).toEqual([]);
  });

  it("leaves the validation of the form to the panel, so its own es/en refusals show and not the browser's bubbles", async () => {
    await render(saved);
    expect(q<HTMLFormElement>("form").noValidate).toBe(true);
  });

  describe("the test panel", () => {
    const answered: ToolTestState = { result: { ok: true, status: 200, duration: "12 ms", preview: "pong" } };

    it("names the scrollable response by its caption and announces the result once, through the message and not a live region", async () => {
      await render(saved, undefined, async () => answered);
      const testForm = q<HTMLTextAreaElement>('textarea[name="input"]').form!;
      await act(async () => testForm.requestSubmit(testForm.querySelector<HTMLButtonElement>('button[type="submit"]')!));

      const region = q<HTMLElement>("section[tabindex]");
      expect(host?.querySelector(`[id="${region.getAttribute("aria-labelledby")}"]`)?.textContent).toBe(texts.test.preview);
      expect(region.textContent).toBe("pong");
      // Status regions (the buttons' loading labels and the result slots) are mounted from the start; only one speaks.
      expect([...(host?.querySelectorAll("[role=status], [role=alert]") ?? [])].filter((node) => node.textContent !== "")).toHaveLength(1);
      expect(has("[aria-live]")).toBe(false);
    });

    it("starts over, with the new example and no old result, when the saved schema changes", async () => {
      await render(saved, undefined, async () => answered, '{"a":1}');
      const testForm = q<HTMLTextAreaElement>('textarea[name="input"]').form!;
      await act(async () => testForm.requestSubmit(testForm.querySelector<HTMLButtonElement>('button[type="submit"]')!));
      expect(has("section[tabindex]")).toBe(true);

      await render(saved, undefined, async () => answered, '{"b":2}');
      expect(q<HTMLTextAreaElement>('textarea[name="input"]').value).toBe('{"b":2}');
      expect(has("section[tabindex]")).toBe(false);
    });
  });
});
