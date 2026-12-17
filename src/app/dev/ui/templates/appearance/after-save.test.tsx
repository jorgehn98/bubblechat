// @vitest-environment happy-dom
// React resets a form when its action ends. The editor's radios and selects are controlled: a reset
// must not put them back on what the first render had, or the next save posts the stale choice
// (a welcome button silently turning from "link" into "message").
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AppearanceEditorTemplate } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import { copy } from "./_copy";
import { appearance, snippet } from "./_sample";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es;
let root: Root;
let host: HTMLElement;
let posted: FormData[];

// happy-dom's form.reset() neither fires the cancelable `reset` event nor honours its cancellation,
// as the HTML spec says it must (browsers do). This gives it that, so the test sees what a browser does.
const resetOfHappyDom = HTMLFormElement.prototype.reset;

function resetLikeABrowser(this: HTMLFormElement): void {
  if (this.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }))) resetOfHappyDom.call(this);
}

beforeEach(() => {
  HTMLFormElement.prototype.reset = resetLikeABrowser;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  posted = [];
});
afterEach(() => {
  HTMLFormElement.prototype.reset = resetOfHappyDom;
  act(() => root.unmount());
  host.remove();
});

const field = <T extends Element>(selector: string): T => {
  const found = host.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

async function submit(): Promise<void> {
  await act(async () => {
    field<HTMLFormElement>("form[novalidate]").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("AppearanceEditorTemplate after its action ends", () => {
  it("keeps the radios and the button kind it was given, so the next save posts them", async () => {
    await act(async () => {
      root.render(
        <AppearanceEditorTemplate
          title="Faro"
          canEditStyle
          sharedSuffixes={[]}
          initial={{ ...appearance, theme: "light", radius: "md" }}
          locales={c.locales}
          instanceName="BubbleChat"
          snippet={snippet}
          action={async (data) => {
            posted.push(data);
          }}
          texts={c.texts}
        />,
      );
    });
    expect(field<HTMLSelectElement>('select[name="texts.es.buttons.0.kind"]').value).toBe("message");

    await act(async () => {
      field<HTMLInputElement>("input[name=theme][value=dark]").click();
      field<HTMLInputElement>("input[name=radius][value=sm]").click();
      field<HTMLInputElement>('input[name="proactive.trigger"][value="idle"]').click();
      const delay = field<HTMLInputElement>('input[name="proactive.delaySeconds"]');
      // React tracks the value property; the prototype setter lets the input event see a change.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(delay, "25");
      delay.dispatchEvent(new Event("input", { bubbles: true }));
      const kind = field<HTMLSelectElement>('select[name="texts.es.buttons.0.kind"]');
      kind.value = "link";
      kind.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await submit();
    expect(posted).toHaveLength(1);
    expect(posted[0]?.get("theme")).toBe("dark");
    expect(posted[0]?.get("proactive.trigger")).toBe("idle");
    expect(posted[0]?.get("proactive.delaySeconds")).toBe("25");
    expect(posted[0]?.get("texts.es.buttons.0.kind")).toBe("link");

    // The action ended and React reset the form: what the person chose is still there ...
    expect(field<HTMLSelectElement>('select[name="texts.es.buttons.0.kind"]').value).toBe("link");
    expect(field<HTMLInputElement>("input[name=theme][value=dark]").checked).toBe(true);
    expect(field<HTMLInputElement>("input[name=radius][value=sm]").checked).toBe(true);
    expect(field<HTMLInputElement>('input[name="proactive.trigger"][value="idle"]').checked).toBe(true);
    expect(field<HTMLInputElement>('input[name="proactive.delaySeconds"]').value).toBe("25");

    // ... and the next save posts it again instead of the first render's choice.
    await submit();
    expect(posted[1]?.get("theme")).toBe("dark");
    expect(posted[1]?.get("radius")).toBe("sm");
    expect(posted[1]?.get("proactive.trigger")).toBe("idle");
    expect(posted[1]?.get("proactive.delaySeconds")).toBe("25");
    expect(posted[1]?.get("texts.es.buttons.0.kind")).toBe("link");
  });

  it("still clears what belongs to the form alone: a chosen file and the remove tick", async () => {
    await act(async () => {
      root.render(
        <AppearanceEditorTemplate
          title="Faro"
          canEditStyle
          sharedSuffixes={[]}
          initial={appearance}
          locales={c.locales}
          instanceName="BubbleChat"
          images={{ logo: "/appearance-images/x/logo?v=1" }}
          action={async () => {}}
          texts={c.texts}
        />,
      );
    });
    const remove = field<HTMLInputElement>("input[name='logo.remove']");
    await act(async () => remove.click());
    expect(remove.checked).toBe(true);
    await submit();
    expect(field<HTMLInputElement>("input[name='logo.remove']").checked).toBe(false);
  });
});
