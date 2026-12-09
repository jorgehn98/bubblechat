// @vitest-environment happy-dom
// While a client's OpenRouter account is pending or failed its bots are seen as unavailable: the page says
// so with a finding, and gives the action that can fix it. It is the admin's page only.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import button from "@/ui/controls/button.module.css";

import { accountView } from "@/app/(panel)/clients/[id]/_openrouter";
import { dictionary } from "@/platform/i18n";
import { ClientDetailTemplate, type ClientDetailTemplateProps } from "@/ui/templates/client/ClientDetailTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { accounts, client } from "./_sample";

const m = dictionary("es");

function page(key: keyof typeof accounts, over: Partial<ClientDetailTemplateProps> & { managementAvailable?: boolean } = {}): string {
  const { managementAvailable, ...rest } = over;
  const view = accountView(m, accounts[key]);
  return renderToStaticMarkup(
    <ClientDetailTemplate
      texts={copy.es.texts}
      client={{ ...client, status: "active", subtitle: "" }}
      section="users"
      tabs={{ users: "/u", bots: "/b", openrouter: "/o" }}
      actions={{ renameHref: "/r", archive: noop, restore: noop, resetPassword: () => noop, deactivate: () => noop, activate: () => noop, createUser: noop }}
      users={[]}
      bots={[]}
      openrouter={{ ...view, managementAvailable: managementAvailable ?? view.managementAvailable, actions: { retry: noop, create: noop, enable: noop, useWorkspace: noop, pasteKey: noop } }}
      {...rest}
    />,
  );
}
const finding = m.clients.detail.openrouter.finding;

const primaryOf = (html: string, label: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const found = [...doc.querySelectorAll("button, a")].find((el) => el.textContent?.includes(label));
  return found?.className.includes(button.primary ?? "primary") ?? null;
};

describe("ClientDetailTemplate OpenRouter finding", () => {
  it("says a pending account leaves the bots unavailable, with a retry", () => {
    const html = page("or-pending");
    expect(html).toContain(finding.pending);
    expect(html).toContain(finding.retry);
  });

  it("says why a failed account failed, in a sentence, and offers the retry", () => {
    const html = page("or-failed");
    expect(html).toContain("OpenRouter no deja que la clave de gestión cree workspaces");
    expect(html).toContain(finding.retry);
  });

  it("leads to the key field when no management key allows a retry", () => {
    const html = page("or-failed", { managementAvailable: false });
    expect(html).not.toContain(finding.retry);
    expect(html).toContain('href="/o#openrouter-key"');
    expect(html).toContain(finding.paste);
  });

  it.each(["or-ready", "or-manual", "or-instance", "or-disabled"] as const)("shows no finding for %s", (key) => {
    expect(page(key)).not.toContain(finding.label);
  });

  it("shows none for an archived client, whose bots are unavailable anyway", () => {
    expect(page("or-failed", { client: { ...client, status: "archived", subtitle: "" } })).not.toContain(finding.label);
  });

  // DESIGN §15: one primary per screen. The Users tab has its own (Crear usuario).
  it("makes the finding's action primary only on the OpenRouter tab", () => {
    expect(primaryOf(page("or-failed"), finding.retry)).toBe(false);
    expect(primaryOf(page("or-failed", { section: "bots" }), finding.retry)).toBe(false);
    expect(primaryOf(page("or-failed", { section: "openrouter" }), finding.retry)).toBe(true);
    expect(primaryOf(page("or-failed", { managementAvailable: false }), finding.paste)).toBe(false);
    expect(primaryOf(page("or-failed", { managementAvailable: false, section: "openrouter" }), finding.paste)).toBe(true);
  });
});
