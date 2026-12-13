// An alert of the operator's automations in the panel: its row in Activity, its detail and its deletion, admin only.
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { createAlertKey, getAlert, ingestAlert } from "@/cores/alerts";
import { closeDb, runMigrations } from "@/platform/db";

import { admin, asClient, seedBot, signedIn } from "../../../contacts/_test-kit";
import ActivityPage from "../../page";
import { deleteAlertAction } from "./actions";
import AlertPage, { generateMetadata } from "./page";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
// The shell reads the brand and the client's name; the page's own markup is what is under test.
vi.mock("../../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const URL_SENT = "https://n8n.example.com/workflow/12/executions/345";

/** A client with a bot and an alerts key, and one error alert of that bot, received twice in its hour. */
async function seedAlert() {
  const seeded = await seedBot();
  const { key } = await createAlertKey(admin, seeded.clientId);
  const body = {
    level: "error",
    source: "n8n · Pedidos",
    title: `Falla el nodo Leer hoja ${seeded.clientId.slice(0, 8)}`,
    detail: "No se puede leer la hoja.\nPermiso denegado.",
    url: URL_SENT,
    at: "2026-12-13T10:15:00Z",
    botId: seeded.botId,
  };
  const first = await ingestAlert({ key, body });
  const again = await ingestAlert({ key, body });
  if (first.kind !== "accepted" || again.kind !== "accepted") throw new Error("the alert was not accepted");
  return { ...seeded, id: first.id, body };
}

const activity = async (query: Record<string, string>) => renderToStaticMarkup(await ActivityPage({ searchParams: Promise.resolve(query) }));
const detail = async (id: string) => renderToStaticMarkup(await AlertPage({ params: Promise.resolve({ id }) }));
/** The text a page shows, without its tags and the comments React puts between adjacent texts. */
const text = (html: string) => html.replaceAll("<!-- -->", "").replaceAll(/<[^>]+>/g, " ");

describe("an automation alert", () => {
  it("shows in Activity, filtered by level and core, with its title linked to its detail and its source", async () => {
    current = signedIn(admin);
    const { id, clientId, body } = await seedAlert();
    const queries: Array<Record<string, string>> = [{ client: clientId }, { client: clientId, level: "error", core: "alerts" }];
    for (const query of queries) {
      const html = await activity(query);
      expect(html).toContain(`href="/activity/alerts/${id}"`);
      expect(html).toContain(body.title);
      expect(html).toContain(body.source);
      expect(html).toContain("Alerta de una automatización");
    }
    // Grouped in its hour: one row, not two.
    expect(text(await activity({ client: clientId }))).toContain("1 en esta página · 1 en total");
    expect(await activity({ client: clientId, level: "warn" })).not.toContain(body.title);
  });

  it("shows everything it says on its detail, its free text in its own direction and its link with the real host", async () => {
    current = signedIn(admin);
    const { id, body } = await seedAlert();
    const html = await detail(id);
    const shown = text(html);
    for (const value of [body.title, body.source, "No se puede leer la hoja.", "Permiso denegado.", "Error", "Dominio: n8n.example.com"]) {
      expect(shown).toContain(value);
    }
    expect(shown).toMatch(/Veces en su hora\s+2/);
    expect(shown).toMatch(/Hora que declaró \(UTC\)\s+13 dic 2026, 10:15:00/);
    expect(html).toContain(`<a href="${URL_SENT}" target="_blank" rel="noopener noreferrer"`);
    expect(html).toMatch(new RegExp(`dir="auto"[^>]*>${body.title}<`));
    // The tab's title is not the alert's text.
    expect(await generateMetadata({ params: Promise.resolve({ id }) })).toEqual({ title: "Alerta de una automatización" });
  });

  it("can be deleted by the admin: its detail is gone and its row says so", async () => {
    current = signedIn(admin);
    const { id, clientId, body } = await seedAlert();
    await expect(deleteAlertAction(id, new FormData())).rejects.toThrow("redirect:/activity?core=alerts");
    expect(await getAlert(admin, id)).toBeNull();
    const html = await activity({ client: clientId });
    expect(html).toContain("Alerta eliminada");
    expect(html).not.toContain(body.title);
    expect(html).not.toContain(`href="/activity/alerts/${id}"`);
    await expect(detail(id)).rejects.toThrow("not-found");
    await expect(deleteAlertAction(id, new FormData())).rejects.toThrow("not-found");
  });

  it("does not exist for a client user, not even its own client's", async () => {
    const { id, clientId } = await seedAlert();
    current = signedIn(asClient(clientId));
    await expect(detail(id)).rejects.toThrow("not-found");
    await expect(generateMetadata({ params: Promise.resolve({ id }) })).rejects.toThrow("not-found");
    await expect(deleteAlertAction(id, new FormData())).rejects.toThrow("not-found");
    await expect(activity({ client: clientId })).rejects.toThrow("not-found");
    expect(await getAlert(admin, id)).not.toBeNull();
  });
});