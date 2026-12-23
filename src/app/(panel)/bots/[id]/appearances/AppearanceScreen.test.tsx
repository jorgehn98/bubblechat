// @vitest-environment happy-dom
// The editor reopens the language tab that has an error, and only for an error in a text: a refusal
// about the domains or an image must not throw the person back to the first tab.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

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

const button = () => host.querySelector<HTMLElement>("form[novalidate] button[type=submit]")!;
/** What each scroll was asked to bring into view: happy-dom has no layout to scroll. */
const scrolled = () => {
  const targets: Array<string | null> = [];
  const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    targets.push(this.textContent);
  });
  onTestFinished(() => spy.mockRestore());
  return targets;
};

describe("AppearanceScreen refused save", () => {
  it("brings the notice into view on every refusal no field explains, says it once and leaves the focus on the button", async () => {
    const targets = scrolled();
    button().focus();
    await save({ errors: {}, notice: { tone: "danger", text: "changed since" } });
    expect(targets).toEqual(["changed since"]);
    await save({ errors: {}, notice: { tone: "danger", text: "changed since" } });
    expect(targets).toEqual(["changed since", "changed since"]);
    expect(document.activeElement).toBe(button());
    expect([...host.querySelectorAll("[role=alert], [role=status]")].filter((node) => node.textContent === "changed since")).toHaveLength(1);
  });

  it("goes to the field that explains the refusal instead", async () => {
    const targets = scrolled();
    button().focus();
    await save({ errors: { name: "bad" }, notice: { tone: "danger", text: "x" } });
    expect(document.activeElement).toBe(host.querySelector("input[name=name]"));
    expect(targets).toEqual([]);
  });

  it("does not move the page when it was saved", async () => {
    const targets = scrolled();
    button().focus();
    await save({ notice: { tone: "success", text: "saved" } });
    expect(targets).toEqual([]);
    expect(document.activeElement).toBe(button());
  });

  it("goes to a file that is too big, refused before it is sent, and not back to it once the save is accepted", async () => {
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="images"
          title="Faro"
          canEditStyle
          initial={appearance}
          sharedSuffixes={[]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          images={{}}
          tooLarge="too large"
          refused="refused"
          action={async () => next}
        />,
      );
    });
    const logo = host.querySelector<HTMLInputElement>("input[type=file][name=logo]")!;
    const choose = (size: number) => {
      const files = new DataTransfer();
      files.items.add(new File([new Uint8Array(size)], "logo.png", { type: "image/png" }));
      logo.files = files.files;
    };
    choose(256 * 1024 + 1);
    button().focus();
    await save({ notice: { tone: "success", text: "never sent" } });
    expect(host.querySelector("[role=alert]")?.textContent).toBe("refused");
    expect(document.activeElement).toBe(logo);

    choose(1);
    button().focus();
    await save({ notice: { tone: "success", text: "saved" } });
    expect(host.textContent).toContain("saved");
    expect(document.activeElement).toBe(button());
  });
});

const typeIn = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const confirmations = () => [...host.querySelectorAll("[role=alert], [role=status]")].filter((node) => node.textContent === "saved");

describe("AppearanceScreen confirmation of a save", () => {
  it("is said once, beside the save button, and goes with the next change", async () => {
    await save({ notice: { tone: "success", text: "saved" } });
    expect(confirmations()).toHaveLength(1);
    expect(confirmations()[0]!.parentElement).toBe(button().parentElement);

    await typeIn(host.querySelector<HTMLInputElement>("input[name=name]")!, "Faro 2");
    expect(confirmations()).toEqual([]);
    await save({ notice: { tone: "success", text: "saved" } });
    expect(confirmations()).toHaveLength(1);
  });
});

const draft = () => host.querySelector<HTMLInputElement>("input[inputmode=url]")!;
const listed = () => [...host.querySelectorAll<HTMLInputElement>("input[name=domains]")].map((input) => input.value);

describe("AppearanceScreen domain typed and not added", () => {
  let posted: FormData[];

  beforeEach(async () => {
    posted = [];
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="domains"
          title="Faro"
          canEditStyle
          initial={{ ...appearance, domains: ["shop.example"] }}
          sharedSuffixes={[]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async (_previous, data) => {
            posted.push(data);
            return next;
          }}
        />,
      );
    });
  });

  it("is saved with the rest and joins the list", async () => {
    await typeIn(draft(), " Second.example ");
    await save({ notice: { tone: "success", text: "saved" } });
    expect(posted[0]!.getAll("domains")).toEqual(["shop.example", "second.example"]);
    expect(listed()).toEqual(["shop.example", "second.example"]);
    expect(draft().value).toBe("");
    expect(host.textContent).toContain("saved");
  });

  it("is in the list to be removed when it is refused, and is not sent twice when it was already there", async () => {
    await typeIn(draft(), "not a domain");
    await save({ errors: { domains: "bad: not a domain" }, notice: { tone: "danger", text: "x" } });
    expect(listed()).toEqual(["shop.example", "not a domain"]);
    await typeIn(draft(), "SHOP.example");
    await save({ notice: { tone: "success", text: "saved" } });
    expect(posted[1]!.getAll("domains")).toEqual(["shop.example", "not a domain"]);
    expect(draft().value).toBe("");
  });
});

const value = (i: number) => host.querySelector<HTMLInputElement>(`input[name="texts.es.buttons.${i}.value"]`);
const marked = () =>
  [...host.querySelectorAll<HTMLInputElement>('input[name^="texts.es.buttons."][aria-invalid=true]')].map((input) => input.value);

describe("AppearanceScreen welcome button refused", () => {
  const refusal: AppearanceFormState = { errors: { "texts.es.buttons.0.value": "bad link" }, notice: { tone: "danger", text: "x" } };

  it("takes its error away with it, from the tab too, and the next refusal is shown", async () => {
    const buttons = [{ label: "A", kind: "link", value: "http://bad.example" }, { label: "B", kind: "link", value: "https://good.example/" }] as const;
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="buttons"
          title="Faro"
          canEditStyle
          initial={{ ...appearance, texts: { ...appearance.texts, es: { ...appearance.texts.es!, buttons: [...buttons] } } }}
          sharedSuffixes={[]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async () => next}
        />,
      );
    });
    await save({ ...refusal });
    expect(value(0)?.getAttribute("aria-invalid")).toBe("true");
    expect(selectedTab()).toContain(c.texts.copy.tabError);

    await act(async () => host.querySelector<HTMLElement>(`[aria-label="${c.texts.copy.removeButton} 1"]`)?.click());
    expect(value(0)?.value).toBe("https://good.example/");
    expect(value(0)?.getAttribute("aria-invalid")).not.toBe("true");
    expect(selectedTab()).not.toContain(c.texts.copy.tabError);

    await save({ ...refusal });
    expect(value(0)?.getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps its error when others are removed, before or after it", async () => {
    const buttons = ["https://a.example/", "http://bad.example", "https://c.example/"].map((url) => ({ label: url, kind: "link" as const, value: url }));
    await act(async () => {
      root.render(
        <AppearanceScreen
          key="three-buttons"
          title="Faro"
          canEditStyle
          initial={{ ...appearance, texts: { ...appearance.texts, es: { ...appearance.texts.es!, buttons } } }}
          sharedSuffixes={[]}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async () => next}
        />,
      );
    });
    const remove = (place: number) =>
      act(async () => host.querySelector<HTMLElement>(`[aria-label="${c.texts.copy.removeButton} ${place}"]`)?.click());
    await save({ errors: { "texts.es.buttons.1.value": "bad link" }, notice: { tone: "danger", text: "x" } });
    expect(marked()).toEqual(["http://bad.example"]);

    await remove(1);
    expect(marked()).toEqual(["http://bad.example"]);
    expect(selectedTab()).toContain(c.texts.copy.tabError);
    await remove(2);
    expect(marked()).toEqual(["http://bad.example"]);
    await remove(1);
    expect(marked()).toEqual([]);
    expect(selectedTab()).not.toContain(c.texts.copy.tabError);
  });
});

describe("AppearanceScreen changes made around a save", () => {
  let answer!: () => void;
  const mount = (domains: string[], sharedSuffixes: string[] = []) =>
    act(async () => {
      root.render(
        <AppearanceScreen
          key="around"
          title="Faro"
          canEditStyle
          initial={{ ...appearance, domains }}
          sharedSuffixes={sharedSuffixes}
          locales={c.locales}
          instanceName="BubbleChat"
          texts={c.texts}
          tooLarge="too large"
          refused="refused"
          action={async () => {
            await new Promise<void>((resolve) => (answer = resolve));
            return { notice: { tone: "success", text: "saved" } };
          }}
        />,
      );
    });
  const finish = () => act(async () => answer());

  it("confirms only what was sent: not what was edited meanwhile, nor a domain typed afterwards", async () => {
    await mount(["shop.example"]);
    const name = host.querySelector<HTMLInputElement>("input[name=name]")!;
    await save({});
    await typeIn(name, "Edited meanwhile");
    await finish();
    expect(name.value).toBe("Edited meanwhile");
    expect(confirmations()).toEqual([]);

    await typeIn(draft(), "second.example");
    await save({});
    await finish();
    expect(listed()).toEqual(["shop.example", "second.example"]);
    expect(confirmations()).toHaveLength(1);
    await typeIn(draft(), "third.example");
    expect(confirmations()).toEqual([]);
  });

  it("keeps in the list both the domain that was being saved and one added meanwhile", async () => {
    await mount(["shop.example"]);
    await typeIn(draft(), "second.example");
    await save({});
    await addDomain("third.example");
    await finish();
    expect(listed().toSorted()).toEqual(["second.example", "shop.example", "third.example"]);
  });

  it("leaves a lost focus on the confirmation, not on the warning about a shared domain above it", async () => {
    await mount(["github.io"], ["github.io"]);
    expect(warnings()).toHaveLength(1);
    await save({});
    await finish();
    expect(document.activeElement?.textContent).toBe("saved");
  });
});
