// @vitest-environment happy-dom
// The new alerts key stays in the browser and is shown once: no later action sends it back, revoking or leaving the
// Alerts tab drops it, and the header's own commands still say what they did while the tab is open.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dictionary } from "@/platform/i18n";
import type { AlertsTabProps } from "@/ui/templates/client/AlertsTab";
import type { IngestTabProps } from "@/ui/templates/client/IngestTab";

import type { ClientState } from "./actions";
import type { AlertKeyState } from "./alert-actions";
import type { IngestKeyState } from "./ingest-actions";
import { ClientDetailScreen } from "./ClientDetailScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("es");
const c = m.clients;
const KEY_1 = `bcalr_${"a".repeat(43)}`;
const KEY_2 = `bcalr_${"b".repeat(43)}`;
const INGEST_1 = `bcing_${"c".repeat(43)}`;
const INGEST_2 = `bcing_${"d".repeat(43)}`;
const active: AlertsTabProps["alertKey"] = { status: "active", prefix: KEY_1.slice(0, 12), created: "13 dic 2026", lastReceived: null, revoked: null };
const ingestActive: IngestTabProps["ingestKey"] = { status: "active", prefix: INGEST_1.slice(0, 12), created: "13 dic 2026", lastUsed: null, revoked: null };

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

type Section = "users" | "alerts" | "ingest";

function mount() {
  const alertAction = vi.fn<(formData: FormData) => Promise<AlertKeyState>>(async (formData) => {
    switch (formData.get("intent")) {
      case "create":
        return { key: KEY_1 };
      case "regenerate":
        return { key: KEY_2 };
      default:
        return { notice: { tone: "success", text: c.alerts.notices.revoked } };
    }
  });
  const ingestAction = vi.fn<(formData: FormData) => Promise<IngestKeyState>>(async (formData) => {
    switch (formData.get("intent")) {
      case "create":
        return { key: INGEST_1 };
      case "regenerate":
        return { key: INGEST_2 };
      default:
        return { notice: { tone: "success", text: c.ingest.notices.revoked } };
    }
  });
  const action = vi.fn<(previous: ClientState, formData: FormData) => Promise<ClientState>>(async () => ({
    notice: { tone: "success", text: c.notices.archived },
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  /** The page as the server renders it: the Alerts tab's props only while it is the section. */
  const render = (section: Section, alertKey: AlertsTabProps["alertKey"] = null, ingestKey: IngestTabProps["ingestKey"] = null) =>
    act(async () =>
      root?.render(
        <ClientDetailScreen
          texts={c.detail}
          intros={{ created: c.created, reset: c.reset }}
          renameHref="#rename"
          client={{ name: "Ciclos Alameda (muestra)", coat: "", status: "active", subtitle: "Alta el 13 de diciembre de 2026" }}
          section={section}
          tabs={{ users: "/c", bots: "/c?tab=bots", openrouter: "/c?tab=openrouter", spend: "/c?tab=spend", alerts: "/c?tab=alerts", ingest: "/c?tab=ingest" }}
          openrouter={{ source: "instance", status: null, workspace: null, keyLabel: null, error: null, managementAvailable: false }}
          users={[]}
          bots={[]}
          action={action}
          spendAction={async () => ({})}
          alerts={
            section === "alerts"
              ? { texts: c.alerts, endpoint: "https://chat.example.com/api/alerts", alertKey, clientActive: true, example: "{}", guideHref: "https://example.com/guide" }
              : undefined
          }
          alertAction={alertAction}
          ingest={
            section === "ingest"
              ? {
                  texts: c.ingest,
                  documentsEndpoint: "https://chat.example.com/api/ingest/documents",
                  catalogueEndpoint: "https://chat.example.com/api/ingest/catalogue",
                  ingestKey,
                  clientActive: true,
                  guideHref: "https://example.com/ingest-guide",
                }
              : undefined
          }
          ingestAction={ingestAction}
        />,
      ),
    );
  return { alertAction, ingestAction, action, render };
}

const submitIn = (form: Element | null | undefined) => act(async () => form?.querySelector<HTMLButtonElement>("button[type=submit]")?.click());
/** The form of a confirmation dialog, by its title. */
const dialog = (title: string) => [...host!.querySelectorAll("dialog")].find((d) => d.textContent?.includes(title));
const createForm = () => [...host!.querySelectorAll("form")].find((form) => form.textContent?.includes(c.alerts.create));
const createIngestForm = () => [...host!.querySelectorAll("form")].find((form) => form.textContent?.includes(c.ingest.create));

describe("ClientDetailScreen, the alerts key", () => {
  it("shows the new key, never sends it back with the next command, and drops it when the key is revoked", async () => {
    const { alertAction, render } = mount();
    await render("alerts");
    await submitIn(createForm());
    expect(host!.innerHTML).toContain(KEY_1);

    // The page reads the key again after the command: now it is active, and only its prefix is on it.
    await render("alerts", active);
    await submitIn(dialog(c.alerts.regenerate.title));
    expect(alertAction).toHaveBeenCalledTimes(2);
    const [call] = alertAction.mock.calls.slice(1);
    expect(call).toHaveLength(1);
    const sent = call![0];
    expect(sent.get("intent")).toBe("regenerate");
    expect(JSON.stringify([...sent])).not.toContain(KEY_1);
    expect(host!.innerHTML).toContain(KEY_2);
    expect(host!.innerHTML).not.toContain(KEY_1);

    await submitIn(dialog(c.alerts.revoke.title));
    expect(host!.innerHTML).toContain(c.alerts.notices.revoked);
    expect(host!.innerHTML).not.toContain(KEY_2);
  });

  it("does not show the key again after leaving the tab and coming back with the same state", async () => {
    const { alertAction, render } = mount();
    await render("alerts");
    await submitIn(createForm());
    expect(host!.innerHTML).toContain(KEY_1);

    await render("users");
    await render("alerts", active);
    expect(host!.innerHTML).not.toContain(KEY_1);
    // Dropping it was not another command.
    expect(alertAction).toHaveBeenCalledTimes(1);
  });

  it("shows the ingest key once, never sends it back and drops it when regenerated or revoked", async () => {
    const { ingestAction, render } = mount();
    await render("ingest");
    await submitIn(createIngestForm());
    expect(host!.innerHTML).toContain(INGEST_1);
    await render("ingest", null, ingestActive);
    await submitIn(dialog(c.ingest.regenerate.title));
    expect(ingestAction).toHaveBeenCalledTimes(2);
    const [call] = ingestAction.mock.calls.slice(1);
    expect(call).toHaveLength(1);
    expect(JSON.stringify([...call![0]])).not.toContain(INGEST_1);
    expect(host!.innerHTML).toContain(INGEST_2);
    expect(host!.innerHTML).not.toContain(INGEST_1);
    await submitIn(dialog(c.ingest.revoke.title));
    expect(host!.innerHTML).toContain(c.ingest.notices.revoked);
    expect(host!.innerHTML).not.toContain(INGEST_2);
  });

  it("does not show the ingest key again after leaving the API tab and coming back", async () => {
    const { ingestAction, render } = mount();
    await render("ingest");
    await submitIn(createIngestForm());
    expect(host!.innerHTML).toContain(INGEST_1);
    await render("users");
    await render("ingest", null, ingestActive);
    expect(host!.innerHTML).not.toContain(INGEST_1);
    expect(ingestAction).toHaveBeenCalledTimes(1);
  });

  it("asks for confirmation before revoking the ingest key and keeps it when cancelled", async () => {
    const { ingestAction, render } = mount();
    await render("ingest", null, ingestActive);
    const trigger = [...host!.querySelectorAll("button")].find((button) => button.textContent?.includes(c.ingest.revoke.trigger));
    expect(trigger).toBeDefined();
    await act(async () => trigger?.click());
    const open = dialog(c.ingest.revoke.title);
    expect(open?.open).toBe(true);
    expect(ingestAction).not.toHaveBeenCalled();
    const cancel = [...(open?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.includes(c.ingest.cancel));
    await act(async () => cancel?.click());
    expect(ingestAction).not.toHaveBeenCalled();
    expect(dialog(c.ingest.revoke.title)?.open).toBe(false);
    await act(async () => trigger?.click());
    await submitIn(dialog(c.ingest.revoke.title));
    expect(ingestAction).toHaveBeenCalledTimes(1);
    expect(host!.innerHTML).toContain(c.ingest.notices.revoked);
  });

  it("still says what Archive did while the API tab, with a result of its own, is open", async () => {
    const { action, render } = mount();
    await render("ingest", null, ingestActive);
    await submitIn(dialog(c.ingest.revoke.title));
    expect(host!.innerHTML).toContain(c.ingest.notices.revoked);
    await submitIn(dialog(c.detail.archive.title.replace("{name}", "Ciclos Alameda (muestra)")));
    expect(action).toHaveBeenCalledTimes(1);
    expect(host!.innerHTML).toContain(c.notices.archived);
    expect(host!.innerHTML).not.toContain(c.ingest.notices.revoked);
  });

  it("still says what Archive did while the Alerts tab, with a result of its own, is open", async () => {
    const { action, render } = mount();
    await render("alerts", active);
    await submitIn(dialog(c.alerts.revoke.title));
    expect(host!.innerHTML).toContain(c.alerts.notices.revoked);

    await submitIn(dialog(c.detail.archive.title.replace("{name}", "Ciclos Alameda (muestra)")));
    expect(action).toHaveBeenCalledTimes(1);
    expect(host!.innerHTML).toContain(c.notices.archived);
    expect(host!.innerHTML).not.toContain(c.alerts.notices.revoked);
  });
});