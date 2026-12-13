// The Alerts tab of a client's page: the key is shown once, by the action's answer, and never by the page.
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { alertKeyStatus, ingestAlert } from "@/cores/alerts";
import { createClient } from "@/cores/clients";
import { closeDb, runMigrations } from "@/platform/db";
import { dictionary } from "@/platform/i18n";

import { admin, asClient, signedIn } from "../../contacts/_test-kit";
import { alertKeyAction } from "./alert-actions";
import ClientPage from "./page";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const m = dictionary("es");
const t = m.clients.alerts;
const intent = (value: string) => {
  const data = new FormData();
  data.set("intent", value);
  return data;
};
const body = { level: "error", source: "n8n", title: "Workflow failed" };
const newClient = async () => (await createClient(admin, { name: `Alertas ${crypto.randomUUID().slice(0, 8)}` })).id;
const tab = async (clientId: string) =>
  renderToStaticMarkup(await ClientPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({ tab: "alerts" }) }));

describe("the client's alerts key", () => {
  it("is given once by the action; the page shows only its prefix, and regenerating or revoking it stops the old one", async () => {
    current = signedIn(admin);
    const clientId = await newClient();
    const empty = await tab(clientId);
    for (const shown of [t.none, t.create, "http://localhost:3000/api/alerts", t.n8n.title]) expect(empty).toContain(shown);

    const { key } = await alertKeyAction(clientId, intent("create"));
    if (key === undefined) throw new Error("no key");
    const active = await tab(clientId);
    expect(active).toContain(`${key.slice(0, 12)}…`);
    expect(active).not.toContain(key);
    expect(active).toContain(t.regenerate.trigger);
    expect(active).toContain(t.never);
    expect(await alertKeyAction(clientId, intent("create"))).toEqual({ notice: { tone: "danger", text: m.errors.codes.key_exists } });

    const { key: second } = await alertKeyAction(clientId, intent("regenerate"));
    if (second === undefined) throw new Error("no key");
    expect(await ingestAlert({ key, body })).toEqual({ kind: "unauthorized" });
    expect((await ingestAlert({ key: second, body })).kind).toBe("accepted");
    expect(await tab(clientId)).not.toContain(t.never);

    expect(await alertKeyAction(clientId, intent("revoke"))).toEqual({ notice: { tone: "success", text: t.notices.revoked } });
    expect(await ingestAlert({ key: second, body })).toEqual({ kind: "unauthorized" });
    const revoked = await tab(clientId);
    for (const shown of [t.status.revoked, t.revokedNote, t.create]) expect(revoked).toContain(shown);
    // The tab's link is there on any tab of the page.
    expect(renderToStaticMarkup(await ClientPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({}) }))).toContain(
      `href="/clients/${clientId}?tab=alerts"`,
    );
  });

  it("cannot be seen, created, regenerated or revoked by a client user, not even of that client", async () => {
    const clientId = await newClient();
    current = signedIn(asClient(clientId));
    await expect(tab(clientId)).rejects.toThrow("not-found");
    for (const command of ["create", "regenerate", "revoke"]) {
      await expect(alertKeyAction(clientId, intent(command))).rejects.toThrow("not-found");
    }
    expect(await alertKeyStatus(admin, clientId)).toBeNull();
  });
});