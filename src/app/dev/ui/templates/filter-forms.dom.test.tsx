// @vitest-environment happy-dom
// The filter forms of the lists are uncontrolled, and a client navigation keeps them mounted.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { ConversationsListTemplate } from "@/ui/templates/conversations/ConversationsListTemplate";
import { ContactsListTemplate } from "@/ui/templates/leads/ContactsListTemplate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("es");
const select = (value: string) => ({ options: ["", "a", "b"].map((option) => ({ value: option, label: option || "Todos" })), value });

type Applied = { bot: string; appearance: string; delivery: string; from?: string; to?: string };
const none: Applied = { bot: "", appearance: "", delivery: "" };

const conversations = ({ bot, appearance, from, to }: Applied) => (
  <ConversationsListTemplate
    rows={[]}
    filters={{ bot: select(bot), appearance: select(appearance), from, to }}
    texts={{ ...m.conversations.list, list: { ...m.conversations.list.list, status: { resolved: "", unresolved: "" }, unclear: "", flagged: "" } }}
  />
);
const contacts = ({ bot, appearance, delivery, from, to }: Applied) => (
  <ContactsListTemplate
    scope="admin"
    rows={[]}
    columns={[]}
    filterAction="/contacts"
    filters={{ bot: select(bot), appearance: select(appearance), delivery, from, to }}
    texts={{ ...m.leads.list, subtitle: "", listMeta: "", delivery: m.leads.delivery }}
  />
);

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const shown = () => Object.fromEntries([...host.querySelectorAll<HTMLSelectElement | HTMLInputElement>("form select, form input")].map((control) => [control.name, control.value]));

it.each([
  ["conversations", conversations, {}],
  ["contacts", contacts, { delivery: "failed" }],
] as const)("the %s filters show what is applied after a link takes them off, and keep a choice not applied yet", async (_name, list, own) => {
  const applied = { bot: "b", appearance: "a", from: "2026-12-01", to: "2026-12-09" };
  await render(list({ ...none, ...applied, ...own }));
  expect(shown()).toEqual({ ...applied, ...own });

  await render(list(none));
  expect(Object.values(shown()).every((value) => value === "")).toBe(true);

  // The same filters again (another page of the list): the choice under way stays.
  host.querySelector<HTMLSelectElement>("select[name=bot]")!.value = "a";
  await render(list(none));
  expect(shown().bot).toBe("a");
});
