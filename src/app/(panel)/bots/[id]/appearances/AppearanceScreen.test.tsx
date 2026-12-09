// @vitest-environment happy-dom
// The editor reopens the language tab that has an error, and only for an error in a text: a refusal
// about the domains or an image must not throw the person back to the first tab.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { copy } from "@/app/dev/ui/templates/appearance/_copy";
import { appearance } from "@/app/dev/ui/templates/appearance/_sample";

import type { AppearanceFormState } from "./actions";
import { AppearanceScreen } from "./AppearanceScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es;
let root: Root;
let host: HTMLElement;
let next: AppearanceFormState;

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <AppearanceScreen
        title="Faro"
        canEditStyle
        initial={appearance}
        locales={c.locales}
        assistantName="Faro"
        instanceName="BubbleChat"
        texts={c.texts}
        tooLarge="too large"
        refused="refused"
        action={async () => next}
      />,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const selectedTab = () => host.querySelector("[role=tab][aria-selected=true]")?.textContent ?? "";
const openTab = (label: string) =>
  act(async () => {
    [...host.querySelectorAll<HTMLElement>("[role=tab]")].find((tab) => tab.textContent?.includes(label))?.click();
  });
const save = (result: AppearanceFormState) => {
  next = result;
  return act(async () => {
    host.querySelector("form[novalidate]")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
};

describe("AppearanceScreen language tabs", () => {
  it("stays on the tab the person is on when the refusal is not about a text", async () => {
    await openTab("Inglés");
    expect(selectedTab()).toContain("Inglés");
    await save({ errors: { domains: "bad domain" }, notice: { tone: "danger", text: "x" } });
    expect(selectedTab()).toContain("Inglés");
  });

  it("goes to the language with an error in a text, even from another tab", async () => {
    await openTab("Inglés");
    await save({ errors: { "texts.es.privacy": "bad" }, notice: { tone: "danger", text: "x" } });
    expect(selectedTab()).toContain("Español");
    await openTab("Inglés");
    await save({ errors: { "texts.es.privacy": "bad" }, notice: { tone: "danger", text: "x" } });
    expect(selectedTab()).toContain("Español");
  });
});
