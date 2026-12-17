import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createAppearance, getAppearance, listAppearances } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { archiveClient, createClient } from "@/cores/clients";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { createAppearanceAction, saveAppearanceAction } from "./actions";

// The actions only need who is asking, the locale and a way to leave the page: the cores are real.
let current: Scope;
vi.mock("../../../_auth/access", () => ({
  requireAdmin: async () => ({ scope: current }),
  requireScope: async () => ({ scope: current }),
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = admin;
});

async function seed() {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const { id } = await createAppearance(admin, botId, {
    name: "Acme",
    domains: ["acme.example"],
    accent: "#5b5bd6",
    theme: "auto",
    position: "right",
  });
  return { clientId, botId, id };
}

/** What the editor posts for its identity, style and signature. */
const style = (over: Record<string, string> = {}): Array<[string, string]> =>
  Object.entries({ name: "Acme", domains: "acme.example", coat: "#5b5bd6", theme: "visitor", position: "right", radius: "lg", "poweredBy.mode": "inherit", ...over });
const aiNotice = (value = "You are talking to an AI.", code = "es"): Array<[string, string]> => [[`texts.${code}.aiNotice`, value]];
const form = (entries: Array<[string, string | Blob]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const png = (bytes: number) => new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: bytes }, () => 1)])], "x.png", { type: "image/png" });

describe("saveAppearanceAction", () => {
  it("saves the admin's style, texts and images, and tells it", async () => {
    const { id } = await seed();
    const state = await saveAppearanceAction(id, {}, form([...style({ name: "Acme 2" }), ...aiNotice("Hello, I am an AI."), ["logo", png(10)]]));
    expect(state).toEqual({ notice: { tone: "success", text: "Appearance saved." } });
    const saved = await getAppearance(admin, id);
    expect(saved).toMatchObject({ name: "Acme 2", texts: { es: { aiNotice: "Hello, I am an AI." } }, imageVersions: { logo: 1 } });
  });

  it("lets a client user change its texts and images, and ignores the style fields it posts anyway", async () => {
    const { id, clientId } = await seed();
    current = { kind: "client", userId: randomUUID(), clientId };
    const state = await saveAppearanceAction(id, {}, form([...style({ radius: "sm", domains: "evil.example" }), ...aiNotice("A client text."), ["avatar", png(10)]]));
    expect(state.notice?.tone).toBe("success");
    const saved = await getAppearance(admin, id);
    expect(saved).toMatchObject({ name: "Acme", domains: ["acme.example"], radius: "lg", texts: { es: { aiNotice: "A client text." } }, imageVersions: { avatar: 1 } });
  });

  it("saves the admin's conversation persistence tick and ignores it when a client user posts it", async () => {
    const { id, clientId } = await seed();
    expect((await getAppearance(admin, id))?.conversationPersistence).toBe(false);
    const state = await saveAppearanceAction(id, {}, form([...style({ conversationPersistence: "on" }), ...aiNotice()]));
    expect(state.notice?.tone).toBe("success");
    expect((await getAppearance(admin, id))?.conversationPersistence).toBe(true);
    current = { kind: "client", userId: randomUUID(), clientId };
    await saveAppearanceAction(id, {}, form([...style({ conversationPersistence: "on" }), ...aiNotice("A client text.")]));
    expect((await getAppearance(admin, id))?.conversationPersistence).toBe(true);
  });

  it("keeps the style of an admin form that did not post it, instead of clearing it", async () => {
    const { id } = await seed();
    await saveAppearanceAction(id, {}, form(aiNotice("Only texts.")));
    expect(await getAppearance(admin, id)).toMatchObject({ name: "Acme", domains: ["acme.example"], texts: { es: { aiNotice: "Only texts." } } });
  });

  it("answers every refused part at once, each under the name the editor reads it by", async () => {
    const { id } = await seed();
    const state = await saveAppearanceAction(
      id,
      {},
      form([
        ...style(),
        ["domains", "not a domain"],
        ["domains", "second.example"],
        ...aiNotice(""),
        ["logo", png(300 * 1024)],
        ["avatar", new File([new Uint8Array([1, 2, 3])], "x.svg", { type: "image/svg+xml" })],
      ]),
    );
    expect(state.notice).toEqual({ tone: "danger", text: "Not saved: check the fields marked in red." });
    expect(Object.keys(state.errors ?? {}).toSorted()).toEqual(["avatar", "domains", "logo", "texts.es.aiNotice"]);
    expect(state.errors?.logo).toBe("The image is over 256 KB: use a smaller one.");
    expect(state.errors?.domains).toMatch(/^Not valid: not a domain\. Write only the domain name,/);
  });

  it("names every refused domain, worded in the plural", async () => {
    const { id } = await seed();
    const state = await saveAppearanceAction(id, {}, form([...style(), ["domains", "not a domain"], ["domains", "also/wrong"]]));
    expect(state.errors?.domains).toMatch(/^Not valid: not a domain, also\/wrong\. Write only domain names,/);
  });

  it("answers an appearance that does not exist (or is another client's) like a missing one", async () => {
    const { id } = await seed();
    const other = await seed();
    current = { kind: "client", userId: randomUUID(), clientId: other.clientId };
    const state = await saveAppearanceAction(id, {}, form(aiNotice()));
    expect(state).toEqual({ errors: {}, notice: { tone: "danger", text: "It no longer exists or you do not have access to it." } });
  });
});

describe("createAppearanceAction", () => {
  it("creates the appearance, lays the posted texts over the defaults and opens its editor", async () => {
    const { botId } = await seed();
    const error = await createAppearanceAction(botId, {}, form([...style({ name: "New" }), ...aiNotice("Created text.")])).catch((e: Error) => e);
    expect((error as Error).message).toMatch(new RegExp(`^redirect:/bots/${botId}/appearances/[0-9a-f-]{36}$`));
    const id = (error as Error).message.split("/").pop() ?? "";
    expect(await getAppearance(admin, id)).toMatchObject({ botId, name: "New", texts: { es: { aiNotice: "Created text." } } });
  });

  it("refuses invalid texts under their own field and creates nothing, so a retry cannot duplicate", async () => {
    const { botId } = await seed();
    const posted = form([...style({ name: "Texts refused" }), ...aiNotice("Fine."), ["texts.es.privacyUrl", "http://not-https.example"]]);
    const state = await createAppearanceAction(botId, {}, posted);
    expect(state.notice).toEqual({ tone: "danger", text: "Not saved: check the fields marked in red." });
    expect(Object.keys(state.errors ?? {})).toEqual(["texts.es.privacyUrl"]);
    expect((await listAppearances(admin, { botId, limit: 10 })).items.map((item) => item.name)).not.toContain("Texts refused");
    // The same form, corrected, creates exactly one.
    const fixed = form([...style({ name: "Texts refused" }), ...aiNotice("Fine."), ["texts.es.privacyUrl", "https://ok.example/privacy"]]);
    const error = await createAppearanceAction(botId, {}, fixed).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/^redirect:/);
    // The bot already had its "Acme" from seed(); the corrected form added exactly one.
    expect((await listAppearances(admin, { botId, limit: 10 })).items.map((item) => item.name).toSorted()).toEqual(["Acme", "Texts refused"]);
  });

  it("says the client is archived and creates nothing", async () => {
    const { botId, clientId } = await seed();
    await archiveClient(admin, clientId);
    const state = await createAppearanceAction(botId, {}, form(style({ name: "Late" })));
    expect(state).toEqual({ errors: {}, notice: { tone: "danger", text: "The client is archived: restore it first." } });
    expect((await listAppearances(admin, { botId, limit: 10 })).items.map((item) => item.name)).not.toContain("Late");
  });

  it("asks for a domain, under the domains field, and creates nothing", async () => {
    const { botId } = await seed();
    const state = await createAppearanceAction(botId, {}, form(style().filter(([name]) => name !== "domains")));
    expect(state.errors).toEqual({ domains: "Add at least one domain: without one, the widget will not load on any site." });
  });
});
