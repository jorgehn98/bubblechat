// @vitest-environment happy-dom
// The two-step flow of a lowered period as the browser runs it: the action answers with a question, the card shows it
// with the number, and the confirm form posts the same months back with `confirmed`; cancelling posts `intent=cancel`.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RetentionCardTexts } from "@/ui/templates/bot/RetentionCard";

import type { RetentionState } from "./retention-actions";
import { RetentionScreen } from "./RetentionScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts: RetentionCardTexts = {
  title: "Conservación de datos",
  note: "Cada día a las 03:15 UTC",
  kinds: {
    conversations: { label: "Conversaciones, en meses", help: "Por defecto, 12." },
    contacts: { label: "Contactos, en meses", help: "Por defecto, 24." },
  },
  save: "Guardar",
  saving: "Guardando…",
  confirmSave: "Confirmar y guardar",
  confirmCancel: "Cancelar",
  confirmCancelling: "Cancelando…",
};

let root: Root;
let host: HTMLElement;
let posted: Array<Record<string, string>>;

async function action(_previous: RetentionState, data: FormData): Promise<RetentionState> {
  const sent = Object.fromEntries([...data.entries()].map(([name, value]) => [name, String(value)]));
  posted.push(sent);
  if (sent.intent === "cancel") return {};
  if (sent.confirmed === undefined && Number(sent.months) < 24)
    return { kind: "contacts", typed: sent.months, confirm: { months: Number(sent.months), text: "Bajarlo a 6 meses borrará 7 contactos en la próxima purga diaria." } };
  return { kind: "contacts", notice: { tone: "success", text: "Guardado." } };
}

beforeEach(async () => {
  posted = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<RetentionScreen values={{ conversations: 12, contacts: 24 }} texts={texts} action={action} />);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const submit = (form: HTMLFormElement | null) =>
  act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const contactsForm = () => host.querySelectorAll("form")[1] as HTMLFormElement;
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));

describe("RetentionScreen", () => {
  it("shows both periods with their current months, as number fields within 1 and 120", () => {
    const inputs = [...host.querySelectorAll<HTMLInputElement>("input[name=months]")];
    expect(inputs.map((input) => [input.value, input.min, input.max, input.required])).toEqual([
      ["12", "1", "120", true],
      ["24", "1", "120", true],
    ]);
  });

  it("asks with the number before a lowered period saves, then posts it again as confirmed, and the question goes away", async () => {
    const months = contactsForm().querySelector<HTMLInputElement>("input[name=months]")!;
    months.value = "6";
    await submit(contactsForm());
    expect(posted).toEqual([{ kind: "contacts", months: "6" }]);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("borrará 7 contactos");
    // The question is under the contacts block only: the conversations' block says nothing.
    expect(host.querySelectorAll("[role=alert]")).toHaveLength(1);

    await submit(button("Confirmar y guardar")!.closest("form"));
    expect(posted.at(-1)).toEqual({ kind: "contacts", months: "6", confirmed: "6" });
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.textContent).toContain("Guardado.");
  });

  it("drops the question when it is cancelled, without saving", async () => {
    contactsForm().querySelector<HTMLInputElement>("input[name=months]")!.value = "6";
    await submit(contactsForm());
    await submit(button("Cancelar")!.closest("form"));
    expect(posted.at(-1)).toEqual({ kind: "contacts", intent: "cancel" });
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(host.textContent).not.toContain("Guardado.");
    // The button that had the focus is gone with the question: it goes back to that period's field.
    expect(document.activeElement).toBe(contactsForm().querySelector("input[name=months]"));
  });
});
