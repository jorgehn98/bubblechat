// @vitest-environment happy-dom
// What a browser does to the editor when a save is refused: React resets the form once its action ends, and the
// selects and checkboxes the admin had set must still show what was typed (LED-D15). happy-dom stands in for the browser.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { copy } from "@/app/dev/ui/templates/lead-form/_copy";
import type { LeadFormTemplateProps } from "@/ui/templates/leads/LeadFormTemplate";

import type { LeadFormState } from "./actions";
import { LeadFormScreen } from "./LeadFormScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const email = { key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true } as const;
const company = { key: "Empresa", labels: { es: "Empresa", en: "Company" }, type: "text", required: false } as const;
const initial: LeadFormTemplateProps["initial"] = {
  enabled: false,
  fields: [email, company],
  webhook: { url: "", enabled: false, format: "envelope", headers: [] },
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const q = <T extends Element>(selector: string) => {
  const found = host?.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

const field = (key: string) => ({ key, labels: { es: key, en: key }, type: "text", required: false }) as const;
const remove = (name: string) => act(async () => q<HTMLElement>(`[aria-label="${copy.es.texts.form.remove.replace("{name}", name)}"]`).click());

/** Sets a control the way a user does, through the events React listens to. */
function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("LeadFormScreen after a refused save", () => {
  it("shows the types, the flags and the secret mark that were typed, as the state the action sent back says", async () => {
    // What the action answers when the form part is refused (the key) and the webhook was typed with a secret.
    const refused: LeadFormState = {
      errors: { "fields.1.key": "The key is not valid." },
      notice: { tone: "danger", text: "Not saved." },
      values: {
        enabled: true,
        fields: [email, { ...company, type: "phone", required: true }],
        webhook: { url: "https://hooks.example.com/x", enabled: true, format: "flat", headers: [{ name: "Authorization", secret: true, pending: true }] },
      },
    };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <LeadFormScreen
          {...{ title: "t", retention: { text: "24 meses", href: "/bots/b?tab=settings" }, locales: [{ code: "es", label: "ES" }, { code: "en", label: "EN" }], maxFields: 12, canTest: false, texts: copy.es.texts }}
          initial={initial}
          action={async () => refused}
          testAction={async () => ({})}
        />,
      );
    });
    // The admin sets the type and the flag, and saves.
    act(() => change(q<HTMLSelectElement>('select[name="fields.1.type"]'), "phone"));
    await act(async () => q<HTMLFormElement>("form").requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));

    expect(q<HTMLSelectElement>('select[name="fields.1.type"]').value).toBe("phone");
    expect(q<HTMLInputElement>('input[name="fields.1.required"]').checked).toBe(true);
    expect(q<HTMLInputElement>('input[name="enabled"]').checked).toBe(true);
    // The body format typed is the one back, not the stored envelope the editor started from.
    expect(q<HTMLSelectElement>('select[name="webhook.format"]').value).toBe("flat");
    // The secret stays a secret, with its value to be typed again: a password input and the box checked.
    expect(q<HTMLInputElement>('input[name="webhook.headers.0.value"]').type).toBe("password");
    expect(q<HTMLInputElement>('input[name="webhook.headers.0.secret"]').checked).toBe(true);
  });

  it("shows the contacts' retention as text with the link to the bot's Ajustes tab, and posts no field for it", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <LeadFormScreen
          {...{ title: "t", retention: { text: "24 meses", href: "/bots/b?tab=settings" }, locales: [{ code: "es", label: "ES" }], maxFields: 12, canTest: false, texts: copy.es.texts }}
          initial={initial}
          action={async () => ({})}
          testAction={async () => ({})}
        />,
      );
    });
    expect(host.textContent).toContain("24 meses");
    expect(host.querySelector<HTMLAnchorElement>('a[href="/bots/b?tab=settings"]')?.textContent).toContain(copy.es.texts.form.retentionLink);
    expect(host.querySelector('[name="retentionMonths"]')).toBeNull();
  });

  it("keeps the refusal of a field with its row when another one is removed, and takes it away with its own", async () => {
    const refused: LeadFormState = {
      errors: { "fields.2.key": "bad key", "fields.2.labels.es": "bad label" },
      notice: { tone: "danger", text: "Not saved." },
      values: { ...initial, fields: [email, field("city"), field("Bad Key"), field("phone")] },
    };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <LeadFormScreen
          {...{ title: "t", retention: { text: "24 meses", href: "/r" }, locales: [{ code: "es", label: "ES" }], maxFields: 12, canTest: false, texts: copy.es.texts }}
          initial={initial}
          action={async () => refused}
          testAction={async () => ({})}
        />,
      );
    });
    await act(async () => q<HTMLFormElement>("form").requestSubmit(q<HTMLButtonElement>('form button[type="submit"]')));
    const marked = () => [...(host?.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]') ?? [])].map((input) => [input.name, input.value]);

    await remove("city");
    expect(marked()).toEqual([["fields.1.key", "Bad Key"], ["fields.1.labels.es", "Bad Key"]]);
    await remove("Bad Key");
    expect(marked()).toEqual([]);
  });
});
