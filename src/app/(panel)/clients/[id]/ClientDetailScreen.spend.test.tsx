// @vitest-environment happy-dom
// The price and source forms of the Gasto tab share one action: a result of one, or of another command of the tab,
// leaves what is typed in the other as it is.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { spendSample } from "@/app/dev/ui/templates/client/_sample";
import { dictionary } from "@/platform/i18n";

import { ClientDetailScreen } from "./ClientDetailScreen";
import type { SpendState } from "./spend-actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("es");
const c = m.clients;
const SAVED: SpendState = { notice: { tone: "success", text: "Hecho." } };
const spendAction = vi.fn<(previous: SpendState, formData: FormData) => Promise<SpendState>>();

let root: Root;
let host: HTMLElement;
/** The page as the server renders it: the Gasto tab's props only while it is the section. */
const render = (section: "spend" | "users") =>
  act(async () =>
    root.render(
      <ClientDetailScreen
        texts={c.detail}
        intros={{ created: c.created, reset: c.reset }}
        renameHref="#rename"
        client={{ name: "Ciclos Alameda (muestra)", coat: "", status: "active", subtitle: "" }}
        section={section}
        tabs={{ users: "/c", bots: "/c?tab=bots", spend: "/c?tab=spend" }}
        openrouter={{ source: "instance", status: null, workspace: null, keyLabel: null, error: null, managementAvailable: false }}
        users={[]}
        bots={[]}
        action={async () => ({})}
        alertAction={async () => ({})}
        ingestAction={async () => ({})}
        spend={section === "spend" ? { texts: m.spend, ...spendSample("es", "spend-no-source", { retry: "#", action: "#", settings: "#", hidden: {} }) } : undefined}
        spendAction={spendAction}
      />,
    ),
  );
beforeEach(async () => {
  spendAction.mockReset().mockResolvedValue(SAVED);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await render("spend");
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const fee = () => host.querySelector<HTMLInputElement>("input[name=monthlyFee]")!;
const project = () => host.querySelector<HTMLInputElement>('input[name=links][value="project:p-alameda"]')!;
const submit = (form: HTMLFormElement | null | undefined) => act(async () => form?.querySelector<HTMLButtonElement>("button[type=submit]")?.click());
const refresh = () => [...host.querySelectorAll("form")].find((form) => form.textContent?.includes(m.spend.refresh.label));

describe("the forms of the Gasto tab", () => {
  it("keep what is typed in the one that was not sent", async () => {
    fee().value = "80,50";
    project().checked = true;
    await submit(refresh());
    expect(spendAction.mock.lastCall?.[1].get("intent")).toBe("refresh");
    expect([fee().value, project().checked]).toEqual(["80,50", true]);

    await submit(project().form);
    expect(spendAction.mock.lastCall?.[1].get("intent")).toBe("source");
    // The one sent starts again from what is stored.
    expect([fee().value, project().checked]).toEqual(["80,50", false]);

    project().checked = true;
    await submit(fee().form);
    expect([fee().value, project().checked]).toEqual(["100.00", true]);
  });

  it("keep a refused price, corrected or not, after another command, and send the focus to no old error", async () => {
    spendAction.mockResolvedValueOnce({ pricing: { fee: "80,505", margin: "20", errors: { monthlyFee: "Dos decimales como mucho." } } });
    fee().value = "80,505";
    await submit(fee().form);
    expect(document.activeElement).toBe(fee());
    fee().blur();

    await submit(project().form);
    expect(fee().value).toBe("80,505");
    expect(document.activeElement).not.toBe(fee());

    await submit(fee().form);
    expect(fee().value).toBe("100.00");
  });

  it("forget a refused price on leaving the tab, so it does not come back looking like the stored one", async () => {
    spendAction.mockResolvedValueOnce({ pricing: { fee: "80,505", margin: "20", errors: { monthlyFee: "Dos decimales como mucho." } } });
    await submit(fee().form);
    await submit(refresh());
    expect(fee().value).toBe("80,505");

    await render("users");
    await render("spend");
    expect(fee().value).toBe("100.00");
    expect(spendAction).toHaveBeenCalledTimes(2);
  });
});
