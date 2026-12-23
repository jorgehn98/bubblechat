import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { appendVisitorMessage, deleteConversation } from "@/cores/conversations";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { dictionary } from "@/platform/i18n";

import { admin, seedClient, signedIn } from "../_test-kit";
import ContactPage from "./page";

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
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
// The shell reads the brand and the client's name; the page's own markup is what is under test.
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const { leads } = dictionary("es");
const resendButton = leads.detail.delivery.resend;

type State = "pending" | "delivered" | "failed";

/** A contact captured on 15 January 2026 by a bot that keeps contacts six months. */
async function seedContact() {
  const seeded = await seedClient("ana@example.test");
  await getDb().execute(sql`update led_forms set retention_months = 6 where bot_id = ${seeded.botId}`);
  await getDb().execute(sql`update led_leads set created_at = '2026-01-15T12:00:00Z' where id = ${seeded.leadId}`);
  return seeded;
}

const setDelivery = (leadId: string, state: State) => getDb().execute(sql`update led_leads set delivery = ${state} where id = ${leadId}`);

const render = async (leadId: string, resend?: string) =>
  renderToStaticMarkup(await ContactPage({ params: Promise.resolve({ id: leadId }), searchParams: Promise.resolve({ resend }) }));

/** Which delivery states the page shows `text` in. */
async function shownIn(leadId: string, text: string, resend?: string): Promise<State[]> {
  const shown: State[] = [];
  for (const state of ["pending", "delivered", "failed"] as const) {
    await setDelivery(leadId, state);
    if ((await render(leadId, resend)).includes(text)) shown.push(state);
  }
  return shown;
}

describe.each(["admin", "client"] as const)("/contacts/[id] for the %s", (role) => {
  const open = async () => {
    const seeded = await seedContact();
    current = signedIn(role === "admin" ? admin : seeded.client);
    return seeded.leadId;
  };

  it("shows when the contact will be deleted", async () => {
    expect(await render(await open())).toContain("15 de julio de 2026");
  });

  it("links to the conversation only while it exists: the contact outlives it", async () => {
    const seeded = await seedContact();
    current = signedIn(role === "admin" ? admin : seeded.client);
    await appendVisitorMessage({ conversationId: seeded.conversationId, text: "Hola" });
    const href = `href="/conversations/${seeded.conversationId}"`;
    expect(await render(seeded.leadId)).toContain(href);
    await deleteConversation(admin, seeded.conversationId);
    const html = await render(seeded.leadId);
    expect(html).toContain("ana@<wbr/>example.test");
    expect(html).not.toContain(href);
  });

  it("offers to resend a failed delivery only", async () => {
    expect(await shownIn(await open(), resendButton)).toEqual(["failed"]);
  });

  it("says the resend is queued only while the delivery is still under way", async () => {
    expect(await shownIn(await open(), leads.resend.queued, "queued")).toEqual(["pending"]);
  });

  it("says why nothing was resent whatever the delivery says now", async () => {
    const leadId = await open();
    await setDelivery(leadId, "delivered");
    expect(await render(leadId, "not_failed")).toContain(leads.resend.not_failed);
  });
});

it("shows a client user no delivery card for a contact that is not sent anywhere", async () => {
  const seeded = await seedContact();
  await getDb().execute(sql`update led_leads set delivery = 'none' where id = ${seeded.leadId}`);
  current = signedIn(seeded.client);
  const html = await render(seeded.leadId);
  expect(html).not.toContain(leads.detail.delivery.clientTitle);
  expect(html).not.toContain(leads.detail.delivery.undelivered);
});
