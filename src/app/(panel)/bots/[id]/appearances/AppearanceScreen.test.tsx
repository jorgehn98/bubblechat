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
        sharedSuffixes={["github.io"]}
        locales={c.locales}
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

const addDomain = (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>("input[inputmode=url]")!;
    // React tracks the value it set: the native setter is what makes it see a typed one.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
const warnings = () => [...host.querySelectorAll("[role=status]")].map((node) => node.textContent ?? "").filter((text) => text.includes("github.io"));

describe("AppearanceScreen conversation persistence checkbox", () => {
  it("starts unchecked and keeps its ticked state after a save action", async () => {
    const box = host.querySelector<HTMLInputElement>("input[type=checkbox][name=conversationPersistence]");
    expect(box).not.toBeNull();
    expect(box?.checked).toBe(false);
    await act(async () => box?.click());
    expect(box?.checked).toBe(true);
    await save({ notice: { tone: "success", text: "saved" } });
    expect(host.querySelector<HTMLInputElement>("input[type=checkbox][name=conversationPersistence]")?.checked).toBe(true);
  });

  it("is disabled for a client user", async () => {
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="client-persistence"
          title="Faro"
          canEditStyle={false}
          initial={appearance}
          sharedSuffixes={["github.io"]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async () => next}
        />,
      );
    });
    const box = host.querySelector<HTMLInputElement>("input[type=checkbox][name=conversationPersistence]");
    expect(box?.closest("fieldset")?.disabled).toBe(true);
  });
});

describe("AppearanceScreen domains on shared hosting", () => {
  it("warns while the entry is the suffix itself, keeps it in what is saved, and drops the warning with it", async () => {
    await addDomain("me.github.io");
    expect(warnings()).toEqual([]);
    await addDomain(" GitHub.IO ");
    expect(warnings()).toEqual([c.texts.identity.domainShared.replace("{domain}", "github.io")]);

    await save({ notice: { tone: "success", text: "saved" } });
    expect([...host.querySelectorAll<HTMLInputElement>("input[name=domains]")].map((input) => input.value)).toContain("github.io");
    expect(warnings()).toHaveLength(1);

    await act(async () => host.querySelector<HTMLElement>(`[aria-label="${c.texts.identity.domainRemove} github.io"]`)?.click());
    expect(warnings()).toEqual([]);
  });

  it("says nothing to a client user, who cannot change the domains", async () => {
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="client"
          title="Faro"
          canEditStyle={false}
          initial={{ ...appearance, domains: ["github.io"] }}
          sharedSuffixes={["github.io"]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async () => next}
        />,
      );
    });
    expect(host.querySelector("input[name=domains][value='github.io']")).not.toBeNull();
    expect(warnings()).toEqual([]);
  });
});

const versioned = (version: string) => (
  <AppearanceScreen
    key="version"
    title="Faro"
    canEditStyle
    initial={appearance}
    sharedSuffixes={[]}
    locales={c.locales}
    instanceName="BubbleChat"
    texts={c.texts}
    tooLarge="too large"
    refused="refused"
    version={version}
    action={async () => next}
  />
);
const render = (version: string) => act(async () => root.render(versioned(version)));
const postedVersion = () => host.querySelector<HTMLInputElement>("input[name=version]")?.value;

describe("AppearanceScreen version", () => {
  it("posts the version its values were loaded with, not a refreshed one, and moves on only with its own saves", async () => {
    await render("v1");
    expect(postedVersion()).toBe("v1");
    // The page was refreshed with somebody else's save: the values on screen are still the old ones.
    await render("v2");
    expect(postedVersion()).toBe("v1");
    await save({ notice: { tone: "success", text: "saved" }, version: "v3" });
    expect(postedVersion()).toBe("v3");
    await render("v4");
    expect(postedVersion()).toBe("v3");
  });
});
