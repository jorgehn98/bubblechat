// @vitest-environment happy-dom
// The link to OpenRouter's models is not the field's help: an error replaces the help, and the link stays.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { AgentFields, type AgentFieldsTexts } from "./AgentFields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts: AgentFieldsTexts = {
  prompt: { label: "Prompt", help: "Instructions" },
  model: { label: "Model", help: "The model id", link: "Browse the models", newTab: "(opens in a new tab)" },
  fallback: { label: "Fallbacks", help: "Up to three", slot: "Fallback" },
  zdr: { label: "ZDR", description: "No retention" },
  policy: "Policy",
};

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

async function render(errors?: { model?: string }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<AgentFields modelsUrl="https://models.example/list" errors={errors} texts={texts} />);
  });
  return host;
}

describe("the required fields", () => {
  it("marks the prompt and the model, which the server refuses empty, as required", async () => {
    const view = await render();
    expect(view.querySelector<HTMLTextAreaElement>('textarea[name="systemPrompt"]')?.required).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[name="model"]')?.required).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[name="fallbackModels"]')?.required).not.toBe(true);
  });
});

describe("the model field", () => {
  it("keeps the link to the list of models when the field has an error, and says the error instead of the help", async () => {
    const view = await render({ model: "Enter a model id." });
    const link = view.querySelector<HTMLAnchorElement>('a[href="https://models.example/list"]');
    expect(link?.textContent).toContain("Browse the models");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(view.textContent).toContain("Enter a model id.");
    expect(view.textContent).not.toContain("The model id");
    expect(view.querySelector('input[name="model"]')?.getAttribute("aria-invalid")).toBe("true");
  });

  it("shows the help and the link when there is no error", async () => {
    const view = await render();
    expect(view.textContent).toContain("The model id");
    expect(view.querySelector('a[href="https://models.example/list"]')).not.toBeNull();
  });
});
