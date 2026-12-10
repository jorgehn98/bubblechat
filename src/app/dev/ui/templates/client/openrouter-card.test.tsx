// @vitest-environment happy-dom
// The OpenRouter card is where a client's key is pasted. It can only ever show the key's obfuscated label:
// the paste field has no value of its own, not even after a refusal, and each action shows only when the
// account can take it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { OpenRouterCard, type OpenRouterCardProps } from "@/ui/templates/client/OpenRouterCard";

import { copy } from "./_copy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { openrouter } = copy.es.texts;
const noop = () => {};
const base: OpenRouterCardProps = {
  source: "managed",
  status: "ready",
  workspace: "bc-alameda · ws_1",
  keyLabel: "sk-or-v1-3f2...a9c",
  error: null,
  managementAvailable: true,
  clientActive: true,
  actions: { create: noop, enable: noop, useWorkspace: noop, pasteKey: noop },
  texts: openrouter,
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
async function mount(props: Partial<OpenRouterCardProps>): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<OpenRouterCard {...base} {...props} />));
  return host;
}
// A submit button holds its label and its pending label.
const hasButton = (el: HTMLElement, label: string) => [...el.querySelectorAll("button")].some((b) => b.textContent?.includes(label));

describe("OpenRouterCard paste-key field", () => {
  it("is a password field with no value, and a refusal comes back as its error with the field still empty", async () => {
    const el = await mount({ errors: { key: "OpenRouter no acepta esta clave." } });
    const key = el.querySelector<HTMLInputElement>("input[name=key]");
    expect(key?.type).toBe("password");
    expect(key?.value).toBe("");
    expect(key?.hasAttribute("value")).toBe(false);
    expect(key?.autocomplete).toBe("off");
    expect(el.textContent).toContain("OpenRouter no acepta esta clave.");
  });

  it("shows the obfuscated label of the key and nothing more of it", async () => {
    const el = await mount({});
    expect(el.textContent).toContain("sk-or-v1-3f2...a9c");
    expect(el.querySelectorAll("input[type=hidden]")).toHaveLength(0);
  });

  it("gives the workspace field back what was typed when it was refused", async () => {
    const el = await mount({ status: "failed", workspaceId: "ws typed", errors: { workspaceId: "No vale." } });
    expect(el.querySelector<HTMLInputElement>("input[name=workspaceId]")?.value).toBe("ws typed");
  });
});

describe("OpenRouterCard actions", () => {
  it.each<[string, Partial<OpenRouterCardProps>, { workspace: boolean; create: boolean; enable: boolean }]>([
    ["no account, with a management key", { status: null, source: "instance", workspace: null, keyLabel: null }, { workspace: true, create: true, enable: false }],
    ["no account, without a management key", { status: null, source: "instance", managementAvailable: false, workspace: null, keyLabel: null }, { workspace: false, create: false, enable: false }],
    ["pending", { status: "pending", keyLabel: null }, { workspace: true, create: false, enable: false }],
    ["failed", { status: "failed", keyLabel: null, error: { text: "x", code: "workspace_forbidden" } }, { workspace: true, create: false, enable: false }],
    ["ready (a workspace cannot replace a key)", {}, { workspace: false, create: false, enable: false }],
    ["disabled with the archived client (restoring it switches the key on)", { status: "disabled", clientActive: false }, { workspace: false, create: false, enable: false }],
    ["disabled on an active client", { status: "disabled" }, { workspace: false, create: false, enable: true }],
    ["disabled and could not be switched on", { status: "disabled", error: { text: "x", code: "enable_failed" } }, { workspace: false, create: false, enable: true }],
  ])("%s", async (_name, props, expected) => {
    const el = await mount(props);
    expect(el.querySelector("input[name=workspaceId]") !== null).toBe(expected.workspace);
    expect(hasButton(el, openrouter.create)).toBe(expected.create);
    expect(hasButton(el, openrouter.enable)).toBe(expected.enable);
    // Pasting a key is always possible.
    expect(el.querySelector("input[name=key]")).not.toBeNull();
  });
});
