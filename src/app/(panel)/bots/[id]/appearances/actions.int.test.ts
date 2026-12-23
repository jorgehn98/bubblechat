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
const versionOf = async (id: string) => (await getAppearance(admin, id))?.version ?? "";
const png = (bytes: number) => new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: bytes }, () => 1)])], "x.png", { type: "image/png" });

describe("saveAppearanceAction", () => {
  it("saves the admin's style, texts and images, and tells it", async () => {
    const { id } = await seed();
    const state = await saveAppearanceAction(id, {}, form([...style({ name: "Acme 2" }), ...aiNotice("Hello, I am an AI."), ["logo", png(10)]]));
    expect(state).toEqual({ notice: { tone: "success", text: "Appearance saved." }, version: await versionOf(id) });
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

  it("says only part was saved when it was, and that nothing was when what it accepted changed nothing", async () => {
    const { id } = await seed();
    const notAnImage = new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" });
    const partly = { tone: "danger", text: "Only part was saved: check the fields marked in red to save the rest." };
    const nothing = { tone: "danger", text: "Not saved: check the fields marked in red." };

    const texts = await saveAppearanceAction(id, {}, form([["version", await versionOf(id)], ...style(), ...aiNotice("A new notice."), ["avatar", notAnImage]]));
    expect(texts.notice).toEqual(partly);
    expect((await getAppearance(admin, id))?.texts.es?.aiNotice).toBe("A new notice.");
    // The same texts again: they are already saved, and the image is still refused.
    const again = await saveAppearanceAction(id, texts, form([["version", texts.version ?? ""], ...style(), ...aiNotice("A new notice."), ["avatar", notAnImage]]));
    expect(again.notice).toEqual(nothing);

    const badLink: Array<[string, string]> = [...style(), ...aiNotice(), ["texts.es.privacyUrl", "http://not-https.example"]];
    const image = await saveAppearanceAction(id, {}, form([...badLink, ["logo", png(10)]]));
    expect(image.notice).toEqual(partly);
    expect((await getAppearance(admin, id))?.imageVersions.logo).toBe(1);
    // No image was sent, so none was saved.
    expect((await saveAppearanceAction(id, {}, form(badLink))).notice).toEqual(nothing);
  });

  it("says only part was saved also when the refusal has no field to mark", async () => {
    const { id } = await seed();
    const button: Array<[string, string]> = [["texts.es.buttons.0.label", ""], ["texts.es.buttons.0.kind", "message"], ["texts.es.buttons.0.value", "Hello"]];
    const state = await saveAppearanceAction(id, {}, form([...style(), ...aiNotice(), ...button, ["logo", png(10)]]));
    expect(state.errors).toEqual({});
    expect(state.notice?.text).toMatch(/^Only part was saved\. \S/);
  });

  it("names every refused domain, worded in the plural", async () => {
    const { id } = await seed();
    const state = await saveAppearanceAction(id, {}, form([...style(), ["domains", "not a domain"], ["domains", "also/wrong"]]));
    expect(state.errors?.domains).toMatch(/^Not valid: not a domain, also\/wrong\. Write only domain names,/);
  });

  it("saves nothing, images included, when the appearance changed after the form was loaded, whoever changed it", async () => {
    const { id, clientId } = await seed();
    const client: Scope = { kind: "client", userId: randomUUID(), clientId };
    const loaded = await versionOf(id);
    const refused = "This appearance changed after you opened it, so nothing was saved. Copy what you want to keep, reload the page and make your changes again.";

    current = client;
    const theirs = await saveAppearanceAction(id, {}, form([["version", loaded], ...aiNotice("The client's text.")]));
    expect(theirs.notice?.tone).toBe("success");
    current = admin;
    const stale = await saveAppearanceAction(id, {}, form([["version", loaded], ...style({ coat: "#112233" }), ...aiNotice("The old text."), ["logo", png(10)]]));
    // The version comes back as it was posted: trying again from the same form is still refused.
    expect(stale).toEqual({ errors: {}, notice: { tone: "danger", text: refused }, version: loaded });
    expect(await getAppearance(admin, id)).toMatchObject({ accent: "#5b5bd6", texts: { es: { aiNotice: "The client's text." } }, imageVersions: { logo: null } });

    const before = await versionOf(id);
    await saveAppearanceAction(id, {}, form([["version", before], ...style(), ...aiNotice("The admin's text.")]));
    current = client;
    const inverse = await saveAppearanceAction(id, {}, form([["version", before], ...aiNotice("The client's text."), ["texts.es.welcome", "Hi"]]));
    expect(inverse.notice).toEqual({ tone: "danger", text: refused });
    expect((await getAppearance(admin, id))?.texts.es?.aiNotice).toBe("The admin's text.");
  });

  it("answers the version of each save, so the same form can save again, also after a refused image", async () => {
    const { id } = await seed();
    const first = await saveAppearanceAction(id, {}, form([["version", await versionOf(id)], ...style(), ...aiNotice("One."), ["logo", png(300 * 1024)]]));
    expect(Object.keys(first.errors ?? {})).toEqual(["logo"]);
    const second = await saveAppearanceAction(id, first, form([["version", first.version ?? ""], ...style(), ...aiNotice("Two.")]));
    expect(second.notice?.tone).toBe("success");
    const third = await saveAppearanceAction(id, second, form([["version", second.version ?? ""], ...style(), ...aiNotice("Three.")]));
    expect(third.notice?.tone).toBe("success");
    expect((await getAppearance(admin, id))?.texts.es?.aiNotice).toBe("Three.");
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

  it("keeps the conversation persistence tick of a new appearance", async () => {
    const { botId } = await seed();
    const posted = form([...style({ name: "Persistent", "conversationPersistence.present": "1", conversationPersistence: "on" }), ...aiNotice()]);
    const error = await createAppearanceAction(botId, {}, posted).catch((e: Error) => e);
    const id = (error as Error).message.split("/").pop() ?? "";
    expect((await getAppearance(admin, id))?.conversationPersistence).toBe(true);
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
