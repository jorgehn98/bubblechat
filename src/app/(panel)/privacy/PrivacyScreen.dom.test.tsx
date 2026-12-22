// @vitest-environment happy-dom
// What the admin can do on the screen: nothing is selected for them, a selection feeds the export and the erase
// forms, the erase button waits for the typed word, and a refused erasure keeps the candidates and the selection.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import type { PrivacyResults } from "@/ui/templates/privacy/PrivacyTemplate";

import type { PrivacyState } from "./actions";
import { PrivacyScreen } from "./PrivacyScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = dictionary("es").privacy;
const row = (id: string, href: string) => ({ id, bot: "Faro", client: "Acme", date: "1 may 2026, 10:00", reasons: ["El email está en sus mensajes o en el contacto"], href });
const results = (ids: string[] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]): PrivacyResults => ({
  leads: [row(ids[0] as string, `/contacts/${ids[0]}`)],
  conversations: [row(ids[1] as string, `/conversations/${ids[1]}`)],
  truncated: false,
});

let root: Root;
let host: HTMLElement;
let next: (intent: string) => PrivacyState;
let posted: Array<Array<[string, string]>>;

async function action(previous: PrivacyState, data: FormData): Promise<PrivacyState> {
  posted.push([...data.entries()].map(([name, value]) => [name, String(value)]));
  return next(String(data.get("intent")));
}

beforeEach(async () => {
  posted = [];
  next = () => ({});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<PrivacyScreen action={action} exportAction="/privacy/export" confirmWord={t.actions.erase.word} locale="es" texts={t} />);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const submit = (form: Element | null | undefined) =>
  act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
// What the screen gets from a real action is a copy that went through the network, never the object the server built.
const search = async (found: PrivacyState, searchId = "search-1") => {
  next = () => structuredClone({ searchId, ...found });
  const value = host.querySelector<HTMLInputElement>("input[name=value]")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(value, "ana@example.test");
  await submit(value.closest("form"));
};
const boxes = () => [...host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]")];
const click = (box: HTMLInputElement) => act(async () => box.click());
const eraseButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(t.actions.erase.confirm)) as HTMLButtonElement;
const type = (value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>("input[name=confirm]")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("PrivacyScreen", () => {
  it("lists the candidates with nothing selected, each with a link that opens in a new tab, and offers no action until something is", async () => {
    await search({ values: { kind: "email", value: "x" }, results: results() });
    expect(boxes()).toHaveLength(2);
    expect(boxes().every((box) => !box.checked)).toBe(true);
    const links = [...host.querySelectorAll<HTMLAnchorElement>("tbody a")];
    expect(links.map((a) => [a.getAttribute("href"), a.target, a.rel])).toEqual([
      ["/contacts/11111111-1111-4111-8111-111111111111", "_blank", "noopener"],
      ["/conversations/22222222-2222-4222-8222-222222222222", "_blank", "noopener"],
    ]);
    expect(host.textContent).toContain(t.actions.none);
    expect(host.querySelector("form[action='/privacy/export']")).toBeNull();
  });

  it("gives each row's checkbox a name of its own: the bot, the date and why it matches", async () => {
    const same = { ...row("11111111-1111-4111-8111-111111111111", "/contacts/a"), date: "1 may 2026, 10:00" };
    const other = { ...row("33333333-3333-4333-8333-333333333333", "/contacts/b"), date: "2 may 2026, 09:00", reasons: [t.results.reasons.phone] };
    const quiet = { ...row("44444444-4444-4444-8444-444444444444", "/conversations/c"), bot: t.unknown, date: undefined };
    await search({ results: { leads: [same, other], conversations: [quiet], truncated: false } });
    const names = boxes().map((box) => box.closest("label")?.textContent);
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toContain("Faro · 1 may 2026, 10:00 · El email");
    expect(names[1]).toContain("2 may 2026, 09:00 · El teléfono");
    expect(names[2]).toContain(`${t.unknown} · ${t.results.conversations.noMessages}`);
  });

  it("feeds the ticked ids, and only them, to the export form (a POST) and to the erase form", async () => {
    await search({ results: results() });
    await click(boxes()[1] as HTMLInputElement);
    const exportForm = host.querySelector<HTMLFormElement>("form[action='/privacy/export']")!;
    expect(exportForm.method).toBe("post");
    expect([...exportForm.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((i) => [i.name, i.value])).toEqual([
      ["conversationIds", "22222222-2222-4222-8222-222222222222"],
    ]);
    const eraseForm = host.querySelector<HTMLInputElement>("input[name=confirm]")!.closest("form")!;
    expect([...eraseForm.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((i) => [i.name, i.value])).toEqual([
      ["intent", "erase"],
      ["conversationIds", "22222222-2222-4222-8222-222222222222"],
    ]);
  });

  it("selects and clears a whole table with its header box", async () => {
    await search({ results: { ...results(), leads: [row("11111111-1111-4111-8111-111111111111", "/c"), row("33333333-3333-4333-8333-333333333333", "/d")] } });
    const header = host.querySelector<HTMLInputElement>("thead input[type=checkbox]")!;
    await click(header);
    expect(boxes().filter((box) => box.checked)).toHaveLength(2);
    await click(header);
    expect(boxes().filter((box) => box.checked)).toHaveLength(0);
  });

  it("keeps the erase button disabled until the exact word is typed", async () => {
    await search({ results: results() });
    await click(boxes()[0] as HTMLInputElement);
    expect(eraseButton().getAttribute("aria-disabled")).toBe("true");
    await type("borrar");
    expect(eraseButton().getAttribute("aria-disabled")).toBe("true");
    await type("BORRAR");
    expect(eraseButton().getAttribute("aria-disabled")).toBeNull();
    // Disabled, a click or a submit does not send the form.
    await type("BORRA");
    expect(eraseButton().type).toBe("button");
  });

  it("keeps the candidates and the selection after a refused erasure, and empties the selection for new candidates", async () => {
    const found = { values: { kind: "email" as const, value: "x" }, results: results() };
    await search(found);
    await click(boxes()[0] as HTMLInputElement);
    next = () => structuredClone({ searchId: "search-1", ...found, formError: t.actions.erase.mismatch });
    await submit(host.querySelector<HTMLInputElement>("input[name=confirm]")!.closest("form"));
    expect(host.textContent).toContain(t.actions.erase.mismatch);
    expect(boxes().map((box) => box.checked)).toEqual([true, false]);

    await search({ results: results(["44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"]) }, "search-2");
    expect(boxes().every((box) => !box.checked)).toBe(true);
  });

  it("announces what a search found in a region that was already there, and moves the focus to the results", async () => {
    const region = host.querySelector("p[role=status]")!;
    expect(region.textContent).toBe("");
    await search({ results: results() });
    expect(host.querySelector("p[role=status]")).toBe(region);
    expect(region.textContent).toBe("Candidatos: 1 contacto, 1 conversación");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(t.results.title);

    await search({ results: { leads: [], conversations: [], truncated: false } }, "search-2");
    expect(region.textContent).toBe(t.results.empty);
    expect(document.activeElement?.textContent).toContain(t.results.empty);
  });

  it("announces the erasure and moves the focus to its report", async () => {
    await search({ results: results() });
    await click(boxes()[0] as HTMLInputElement);
    next = () => ({ report: { erased: { leads: 1, conversations: 0 }, delivered: "", possible: "", external: "" } });
    await submit(host.querySelector<HTMLInputElement>("input[name=confirm]")!.closest("form"));
    expect(host.querySelector("p[role=status]")?.textContent).toContain("Borrado: 1 contacto");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(t.report.title);
  });

  it("says that no contact was sent to a webhook only when none was delivered nor attempted", async () => {
    const reportWith = async (possible: string) => {
      await search({ results: results() });
      await click(boxes()[0] as HTMLInputElement);
      next = (intent) => (intent === "reset" ? {} : { report: { erased: { leads: 1, conversations: 0 }, delivered: "", possible, external: "" } });
      await submit(host.querySelector<HTMLInputElement>("input[name=confirm]")!.closest("form"));
      const text = host.textContent;
      await submit([...host.querySelectorAll("button")].find((b) => b.textContent?.includes(t.report.again))?.closest("form"));
      return text;
    };
    expect(await reportWith("")).toContain(t.report.noDelivered);
    const attempted = await reportWith("3 jul 2026, 11:00");
    expect(attempted).not.toContain(t.report.noDelivered);
    expect(attempted).toContain("3 jul 2026, 11:00");
  });

  it("shows the report instead of the candidates after an erasure, with what stays outside, and goes back with the new search button", async () => {
    await search({ results: results() });
    next = (intent) =>
      intent === "reset"
        ? {}
        : { report: { erased: { leads: 1, conversations: 2 }, delivered: "1 may 2026, 10:00", possible: "3 jul 2026, 11:00", external: "stock (2)" } };
    await submit(host.querySelector<HTMLInputElement>("input[name=confirm]")?.closest("form") ?? host.querySelector("form"));
    expect(host.querySelector("tbody")).toBeNull();
    expect(host.textContent).toContain("Borrado: 1 contacto y 2 conversaciones.");
    expect(host.textContent).toContain("Contactos que ya se habían enviado a un webhook, que los conserva: 1 may 2026, 10:00.");
    expect(host.textContent).toContain("no confirmó la recepción");
    expect(host.textContent).toContain("3 jul 2026, 11:00");
    expect(host.textContent).toContain("herramientas externas, cuyos dueños conservan lo que se les envió: stock (2).");
    expect(host.textContent).toContain(t.report.backups);
    expect(host.textContent).toContain(t.report.browserSession);

    const again = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(t.report.again));
    await submit(again?.closest("form"));
    expect(host.textContent).not.toContain("Borrado:");
  });
});
