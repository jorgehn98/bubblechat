import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot, setBotFeedbackEnabled, setBotLanguages, updateAgentConfig } from "@/cores/bots";
import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { VISITOR_LANGUAGES } from "@/platform/i18n";

import {
  appearanceImage,
  appearancesOfBots,
  authorizeOrigin,
  brandFor,
  contactNotice,
  conversationPersistenceOf,
  createAppearance,
  embedSnippet,
  getAppearance,
  getDefaultBranding,
  listAppearances,
  publicConfig,
  setAppearanceImage,
  setDefaultBranding,
  statusMessages,
  updateAppearance,
} from ".";
import { defaultTexts, langTextsSchema, type AppearanceTexts } from "./internal/texts";
import { appAppearances } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);
const style: Parameters<typeof createAppearance>[2] = { name: "Acme", domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" };

async function seed() {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId, client: asClient(clientId) };
}
async function seedAppearance(extra: Partial<Parameters<typeof createAppearance>[2]> = {}) {
  const base = await seed();
  const { id } = await createAppearance(admin, base.botId, { ...style, ...extra });
  return { ...base, id };
}

const auditOf = async (id: string) => (await auditFor({ type: "appearance", id }, { limit: 30 })).items.toReversed();
const actionsOf = async (id: string) => (await auditOf(id)).map((entry) => entry.change.action);
const fieldsOf = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as InvalidInputError).fields;
const get = async (id: string) => {
  const found = await getAppearance(admin, id);
  if (!found) throw new Error("appearance missing");
  return found;
};

const png = (...tail: number[]) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...tail]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("appearances: shared hosting suffixes", () => {
  it("warns only: such a domain is saved on create and on update, and keeps authorising its subdomains", async () => {
    const { id } = await seedAppearance({ domains: ["github.io"] });
    expect((await get(id)).domains).toEqual(["github.io"]);
    expect(await authorizeOrigin(id, "https://someone.github.io")).not.toBeNull();

    await updateAppearance(admin, id, { domains: ["github.io", "Vercel.App"] });
    expect((await get(id)).domains).toEqual(["github.io", "vercel.app"]);
  });
});

describe("appearances: create", () => {
  it("creates an appearance with default texts, both languages and no images, and records it", async () => {
    const { id, botId, clientId } = await seedAppearance({ domains: ["Acme.example", "shop.acme.example"] });
    expect(await get(id)).toMatchObject({
      id,
      botId,
      clientId,
      name: "Acme",
      domains: ["acme.example", "shop.acme.example"],
      accent: "#5b5bd6",
      theme: "auto",
      position: "right",
      radius: "lg",
      conversationPersistence: false,
      proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
      languages: ["es", "en"],
      poweredBy: { mode: "inherit", name: null, url: null },
      imageVersions: { logo: null, avatar: null },
      texts: { es: defaultTexts.es.stored, en: defaultTexts.en.stored },
    });
    const [entry] = await auditOf(id);
    expect(entry).toMatchObject({
      actor: { type: "admin", id: admin.userId },
      subject: { type: "appearance", id, clientId },
      change: { action: "appearance.create", fields: ["name", "domains", "accent", "theme", "position", "radius", "conversationPersistence", "poweredBy", "proactive", "texts"] },
    });
  });

  it("rejects an unknown, malformed or foreign-less bot as not found, and a client user outright", async () => {
    const { botId, client } = await seed();
    await expect(createAppearance(admin, randomUUID(), style)).rejects.toThrow(NotFoundError);
    await expect(createAppearance(admin, "not-a-uuid", style)).rejects.toThrow(NotFoundError);
    await expect(createAppearance(client, botId, style)).rejects.toThrow(ForbiddenError);
    expect((await listAppearances(admin, { botId, limit: 10 })).total).toBe(0);
  });

  it("lays the given texts over the defaults when it creates, with the same merge as an update", async () => {
    const { botId } = await seed();
    const { id } = await createAppearance(admin, botId, {
      ...style,
      texts: { en: { welcome: "Created welcome", buttons: [{ label: "Docs", kind: "link", value: "https://acme.example/docs" }] }, es: { welcome: undefined } },
    });
    const created = await get(id);
    expect(created.texts.en).toEqual({
      ...defaultTexts.en.stored,
      welcome: "Created welcome",
      buttons: [{ label: "Docs", kind: "link", value: "https://acme.example/docs" }],
    });
    expect(created.texts.es).toEqual(defaultTexts.es.stored);
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("creates nothing when the given texts are invalid, and names every path", async () => {
    const { botId } = await seed();
    const fields = await fieldsOf(
      createAppearance(admin, botId, {
        ...style,
        texts: { es: { privacyUrl: "http://nope.example", aiNotice: " " }, en: { buttons: [{ label: "Go", kind: "link", value: "javascript:alert(1)" }] } },
      }),
    );
    expect(fields).toEqual({
      "texts.es.privacyUrl": "invalid",
      "texts.es.aiNotice": "required",
      "texts.en.buttons.0.value": "invalid",
    });
    expect(await listAppearances(admin, { botId, limit: 10 })).toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it("validates every field with its code", async () => {
    const { botId } = await seed();
    const create = (change: object) => createAppearance(admin, botId, { ...style, ...change });
    expect(await fieldsOf(create({ name: " " }))).toEqual({ name: "required" });
    expect(await fieldsOf(create({ accent: "#abc" }))).toEqual({ accent: "invalid" });
    expect(await fieldsOf(create({ domains: [] }))).toEqual({ domains: "required" });
    expect(await fieldsOf(create({ domains: ["acme.example", "https://x.example"] }))).toEqual({ "domains.1": "invalid" });
    expect(await fieldsOf(create({ poweredBy: { mode: "override", name: "S" } }))).toEqual({ "poweredBy.url": "required" });
    expect(await fieldsOf(create({ proactive: { enabled: true, trigger: "later", delaySeconds: 10 } }))).toEqual({ "proactive.trigger": "invalid" });
    expect(await fieldsOf(create({ proactive: { enabled: true, trigger: "idle", delaySeconds: 1.5 } }))).toEqual({ "proactive.delaySeconds": "invalid" });
    expect(await fieldsOf(create({ proactive: { enabled: true, trigger: "idle", delaySeconds: -1 } }))).toEqual({ "proactive.delaySeconds": "invalid" });
    expect(await fieldsOf(create({ proactive: { enabled: true, trigger: "idle", delaySeconds: 301 } }))).toEqual({ "proactive.delaySeconds": "invalid" });
    expect(await fieldsOf(create({ proactive: { enabled: true, trigger: "idle", delaySeconds: "10" } }))).toEqual({ "proactive.delaySeconds": "invalid" });
    expect((await listAppearances(admin, { botId, limit: 10 })).total).toBe(0);
  });
});

describe("appearances: client archived", () => {
  it("refuses a new appearance for a bot whose client is archived, like createBot, and restores with the client", async () => {
    const { clientId, botId } = await seed();
    await archiveClient(admin, clientId);
    await expect(createAppearance(admin, botId, style)).rejects.toThrow(new ConflictError("client_archived"));
    expect((await listAppearances(admin, { botId, limit: 10 })).total).toBe(0);
    await restoreClient(admin, clientId);
    await expect(createAppearance(admin, botId, style)).resolves.toHaveProperty("id");
  });
});

describe("appearances: update", () => {
  it("changes only the given fields and records exactly those", async () => {
    const { id } = await seedAppearance();
    await updateAppearance(admin, id, { name: "Acme Support", radius: "sm", domains: ["acme.example", "acme.org"] });
    await updateAppearance(admin, id, { poweredBy: { mode: "override", name: "Studio", url: "https://studio.example" } });
    await updateAppearance(admin, id, { proactive: { enabled: true, trigger: "idle", delaySeconds: 30 } });
    await updateAppearance(admin, id, { texts: { en: { welcome: "Welcome!" } } });
    const after = await get(id);
    expect(after).toMatchObject({
      name: "Acme Support",
      radius: "sm",
      domains: ["acme.example", "acme.org"],
      accent: "#5b5bd6",
      theme: "auto",
      proactive: { enabled: true, trigger: "idle", delaySeconds: 30 },
      poweredBy: { mode: "override", name: "Studio", url: "https://studio.example/" },
    });
    expect(after.texts.en).toEqual({ ...defaultTexts.en.stored, welcome: "Welcome!" });
    expect(after.texts.es).toEqual(defaultTexts.es.stored);
    expect((await auditOf(id)).slice(1).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["appearance.update", ["name", "domains", "radius"]],
      ["appearance.update", ["poweredBy"]],
      ["appearance.update", ["proactive"]],
      ["appearance.update", ["texts"]],
    ]);
  });

  it("turns conversation persistence on once, audits the field and keeps it when the patch leaves it out", async () => {
    const { id } = await seedAppearance();
    expect((await get(id)).conversationPersistence).toBe(false);
    await updateAppearance(admin, id, { conversationPersistence: true });
    expect((await get(id)).conversationPersistence).toBe(true);
    await updateAppearance(admin, id, { name: "Acme Shop" });
    expect(await get(id)).toMatchObject({ name: "Acme Shop", conversationPersistence: true });
    expect(await actionsOf(id)).toEqual(["appearance.create", "appearance.update", "appearance.update"]);
    expect((await auditOf(id)).slice(1).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["appearance.update", ["conversationPersistence"]],
      ["appearance.update", ["name"]],
    ]);
  });

  it("refuses a change made over another version, to the microsecond, and changes nothing", async () => {
    const { id } = await seedAppearance();
    const { version } = await get(id);
    const saved = await updateAppearance(admin, id, { name: "Acme 2" }, version);
    expect(saved).not.toBe(version);
    expect((await get(id)).version).toBe(saved);
    await expect(updateAppearance(admin, id, { name: "Acme 3" }, version)).rejects.toThrow(new ConflictError("appearance_changed"));
    expect(await get(id)).toMatchObject({ name: "Acme 2", version: saved });
    // One microsecond away is another version: a Date would not tell them apart.
    await getDb().update(appAppearances).set({ updatedAt: sql`${appAppearances.updatedAt} + interval '1 microsecond'` }).where(eq(appAppearances.id, id));
    await expect(updateAppearance(admin, id, { name: "Acme 3" }, saved)).rejects.toThrow(ConflictError);
    expect(await actionsOf(id)).toEqual(["appearance.create", "appearance.update"]);
  });

  it("accepts a repeated save that changes nothing whatever its version, and a change that names none", async () => {
    const { id } = await seedAppearance();
    const { version } = await get(id);
    const saved = await updateAppearance(admin, id, { name: "Acme 2" }, version);
    // The answer of the first one was lost and the same form is sent again.
    expect(await updateAppearance(admin, id, { name: "Acme 2" }, version)).toBe(saved);
    await updateAppearance(admin, id, { name: "Acme 3" });
    expect((await get(id)).name).toBe("Acme 3");
  });

  it("an absent key keeps the stored value, and a patch that changes nothing records nothing", async () => {
    const { id } = await seedAppearance({ poweredBy: { mode: "hide" } });
    await updateAppearance(admin, id, {});
    await updateAppearance(admin, id, { name: "  Acme ", accent: "#5B5BD6", texts: { es: {} } });
    await updateAppearance(admin, id, { name: undefined, texts: { es: { welcome: undefined } } });
    expect(await get(id)).toMatchObject({ name: "Acme", poweredBy: { mode: "hide" }, texts: { es: defaultTexts.es.stored } });
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
    // Going back to inherit drops the stored override.
    await updateAppearance(admin, id, { poweredBy: { mode: "override", name: "S", url: "https://s.example" } });
    await updateAppearance(admin, id, { poweredBy: { mode: "inherit", name: "S", url: "https://s.example" } });
    expect((await get(id)).poweredBy).toEqual({ mode: "inherit", name: null, url: null });
  });

  it("refuses texts that would leave the AI notice empty or carry an unsafe link, changing nothing", async () => {
    const { id } = await seedAppearance();
    expect(await fieldsOf(updateAppearance(admin, id, { texts: { es: { aiNotice: "  " } } }))).toEqual({ "texts.es.aiNotice": "required" });
    expect(
      await fieldsOf(updateAppearance(admin, id, { texts: { en: { buttons: [{ label: "Go", kind: "link", value: "http://x.example" }] } } })),
    ).toEqual({ "texts.en.buttons.0.value": "invalid" });
    expect(await fieldsOf(updateAppearance(admin, id, { texts: { en: { privacyUrl: "javascript:alert(1)" } } }))).toEqual({
      "texts.en.privacyUrl": "invalid",
    });
    expect(await fieldsOf(updateAppearance(admin, id, { botId: randomUUID() } as never))).toEqual({ input: "invalid" });
    expect((await get(id)).texts).toEqual({ es: defaultTexts.es.stored, en: defaultTexts.en.stored });
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("answers a malformed or unknown id as not found", async () => {
    for (const id of ["not-a-uuid", randomUUID()]) {
      await expect(updateAppearance(admin, id, { name: "X" })).rejects.toThrow(NotFoundError);
      await expect(setAppearanceImage(admin, id, "logo", null)).rejects.toThrow(NotFoundError);
      expect(await getAppearance(admin, id)).toBeNull();
    }
  });
});

describe("appearances: a client user", () => {
  it("edits the texts of its own appearance and nothing else", async () => {
    const { id, client } = await seedAppearance();
    await updateAppearance(client, id, { texts: { es: { welcome: "Hola desde el cliente" }, en: { buttons: [{ label: "Hi", kind: "message", value: "Hello" }] } } });
    const after = await get(id);
    expect(after.texts.es?.welcome).toBe("Hola desde el cliente");
    expect(after.texts.en?.buttons).toEqual([{ label: "Hi", kind: "message", value: "Hello" }]);
    const [, update] = await auditOf(id);
    expect(update).toMatchObject({ actor: { type: "user", id: client.userId }, change: { action: "appearance.update", fields: ["texts"] } });
  });

  it.each([
    ["name", { name: "Hijack" }],
    ["domains", { domains: ["evil.example"] }],
    ["accent", { accent: "#ff0000" }],
    ["theme", { theme: "dark" }],
    ["position", { position: "left" }],
    ["radius", { radius: "sm" }],
    ["conversationPersistence", { conversationPersistence: true }],
    ["poweredBy", { poweredBy: { mode: "hide" } }],
    ["proactive", { proactive: { enabled: true, trigger: "idle", delaySeconds: 20 } }],
    ["a field that does not exist", { botId: randomUUID() }],
  ])("cannot patch %s, even next to texts, and nothing at all changes", async (_, forbidden) => {
    const { id, client } = await seedAppearance();
    const before = await get(id);
    await expect(updateAppearance(client, id, forbidden as never)).rejects.toThrow(ForbiddenError);
    await expect(updateAppearance(client, id, { ...forbidden, texts: { es: { welcome: "Smuggled" } } } as never)).rejects.toThrow(ForbiddenError);
    expect(await get(id)).toEqual(before);
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("cannot see, edit or change images of another client's appearance", async () => {
    const own = await seedAppearance();
    const other = await seedAppearance();
    expect(await getAppearance(own.client, other.id)).toBeNull();
    await expect(updateAppearance(own.client, other.id, { texts: { es: { welcome: "x" } } })).rejects.toThrow(NotFoundError);
    await expect(setAppearanceImage(own.client, other.id, "logo", { bytes: png(), type: "image/png" })).rejects.toThrow(NotFoundError);
    expect((await get(other.id)).imageVersions.logo).toBeNull();
    expect(await actionsOf(other.id)).toEqual(["appearance.create"]);
  });

  it("cannot create appearances or touch the default Powered by", async () => {
    const { botId, client } = await seed();
    await expect(createAppearance(client, botId, style)).rejects.toThrow(ForbiddenError);
    await expect(getDefaultBranding(client)).rejects.toThrow(ForbiddenError);
    await expect(setDefaultBranding(client, { name: "x", url: "https://x.example" })).rejects.toThrow(ForbiddenError);
  });
});

describe("appearances: images", () => {
  it("stores, replaces and removes an image, and its version only ever grows", async () => {
    const { id, client } = await seedAppearance();
    await setAppearanceImage(admin, id, "logo", { bytes: png(1), type: "image/png" });
    expect((await get(id)).imageVersions).toEqual({ logo: 1, avatar: null });
    expect(await appearanceImage(id, "logo")).toEqual({ bytes: png(1), type: "image/png", version: 1 });
    expect(await appearanceImage(id, "avatar")).toBeNull();

    await setAppearanceImage(client, id, "logo", { bytes: jpeg, type: "image/jpeg" });
    expect(await appearanceImage(id, "logo")).toEqual({ bytes: jpeg, type: "image/jpeg", version: 2 });

    await setAppearanceImage(admin, id, "logo", null);
    await setAppearanceImage(admin, id, "logo", null);
    expect(await appearanceImage(id, "logo")).toBeNull();
    expect((await get(id)).imageVersions.logo).toBeNull();

    // A new image after a removal never reuses a version a cache may still hold.
    await setAppearanceImage(admin, id, "logo", { bytes: png(9), type: "image/png" });
    expect(await appearanceImage(id, "logo")).toEqual({ bytes: png(9), type: "image/png", version: 4 });
    await setAppearanceImage(admin, id, "avatar", { bytes: png(5), type: "image/png" });
    expect((await get(id)).imageVersions).toEqual({ logo: 4, avatar: 1 });

    expect((await auditOf(id)).slice(1).map((entry) => [entry.actor.type, entry.change.action, entry.change.fields])).toEqual([
      ["admin", "appearance.image_set", ["logo"]],
      ["user", "appearance.image_set", ["logo"]],
      ["admin", "appearance.image_remove", ["logo"]],
      ["admin", "appearance.image_set", ["logo"]],
      ["admin", "appearance.image_set", ["avatar"]],
    ]);
  });

  it("checks the bytes, the size and the kind, naming the field", async () => {
    const { id } = await seedAppearance();
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
    expect(await fieldsOf(setAppearanceImage(admin, id, "logo", { bytes: svg, type: "image/svg+xml" }))).toEqual({ logo: "unsupported_type" });
    expect(await fieldsOf(setAppearanceImage(admin, id, "avatar", { bytes: svg, type: "image/png" }))).toEqual({ avatar: "type_mismatch" });
    expect(await fieldsOf(setAppearanceImage(admin, id, "logo", { bytes: new Uint8Array(), type: "image/png" }))).toEqual({ logo: "required" });
    const large = new Uint8Array(256 * 1024 + 1);
    large.set(png());
    expect(await fieldsOf(setAppearanceImage(admin, id, "logo", { bytes: large, type: "image/png" }))).toEqual({ logo: "too_large" });
    expect(await fieldsOf(setAppearanceImage(admin, id, "banner" as never, { bytes: png(), type: "image/png" }))).toEqual({ kind: "invalid" });
    expect((await get(id)).imageVersions).toEqual({ logo: null, avatar: null });
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("serves nothing for a malformed id or an unknown kind", async () => {
    const { id } = await seedAppearance();
    await setAppearanceImage(admin, id, "logo", { bytes: png(), type: "image/png" });
    expect(await appearanceImage("not-a-uuid", "logo")).toBeNull();
    expect(await appearanceImage(id, "banner")).toBeNull();
    expect(await appearanceImage(randomUUID(), "logo")).toBeNull();
  });
});

describe("appearances: default Powered by", () => {
  it("starts as BubbleChat's own, is set as a pair, restores with nulls and records the field names", async () => {
    const initial = { name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" };
    try {
      expect(await getDefaultBranding(admin)).toEqual(initial);
      await setDefaultBranding(admin, { name: " Studio ", url: "https://studio.example" });
      await setDefaultBranding(admin, { name: "Studio", url: "https://studio.example" });
      expect(await getDefaultBranding(admin)).toEqual({ name: "Studio", url: "https://studio.example/" });
      await setDefaultBranding(admin, { name: "Studio 2", url: "https://studio.example" });
      expect(await getDefaultBranding(admin)).toEqual({ name: "Studio 2", url: "https://studio.example/" });
      // One half alone is refused, and nothing changes.
      expect(await fieldsOf(setDefaultBranding(admin, { name: "Only a name", url: null }))).toEqual({ url: "required" });
      expect(await fieldsOf(setDefaultBranding(admin, { name: null, url: "https://only-a-link.example" }))).toEqual({ name: "required" });
      expect(await fieldsOf(setDefaultBranding(admin, { name: "Studio", url: "http://studio.example" }))).toEqual({ url: "invalid" });
      expect(await fieldsOf(setDefaultBranding(admin, { name: "", url: "https://studio.example" }))).toEqual({ name: "required" });
      expect(await getDefaultBranding(admin)).toEqual({ name: "Studio 2", url: "https://studio.example/" });
    } finally {
      await setDefaultBranding(admin, { name: null, url: null });
    }
    expect(await getDefaultBranding(admin)).toEqual(initial);
    const entries = (await auditFor({ type: "appearances.defaults", id: "1" }, { limit: 50 })).items.toReversed();
    expect(entries.slice(-3).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["appearances.default_branding", ["name", "url"]],
      ["appearances.default_branding", ["name"]],
      ["appearances.default_branding", ["name", "url"]],
    ]);
  });
});

describe("appearances: origin and public config", () => {
  it("authorizes an origin of its domains and answers everything else, an unknown id included, with null", async () => {
    const { id, botId, clientId } = await seedAppearance({ domains: ["acme.example"] });
    const granted = { appearanceId: id, botId, clientId };
    expect(await authorizeOrigin(id, "https://acme.example")).toEqual(granted);
    // The id comes back as stored: a uuid in capitals cannot make a second key for the same appearance.
    expect(await authorizeOrigin(id.toUpperCase(), "https://acme.example")).toEqual(granted);
    expect(await authorizeOrigin(id, "https://shop.acme.example:8443")).toEqual(granted);
    expect(await authorizeOrigin(id, "https://badacme.example")).toBeNull();
    expect(await authorizeOrigin(id, "https://acme.example.evil.net")).toBeNull();
    expect(await authorizeOrigin(id, "http://acme.example")).toBeNull();
    expect(await authorizeOrigin(id, undefined)).toBeNull();
    expect(await authorizeOrigin(id, null)).toBeNull();
    expect(await authorizeOrigin(id, "null")).toBeNull();
    expect(await authorizeOrigin(randomUUID(), "https://acme.example")).toBeNull();
    expect(await authorizeOrigin("not-a-uuid", "https://acme.example")).toBeNull();
  });

  it("accepts the loopback origin only for the entry localhost (this run is not production)", async () => {
    const { id } = await seedAppearance({ domains: ["localhost"] });
    expect(await authorizeOrigin(id, "http://localhost:3000")).not.toBeNull();
    const other = await seedAppearance({ domains: ["acme.example"] });
    expect(await authorizeOrigin(other.id, "http://localhost:3000")).toBeNull();
  });

  it("builds the public config from what is stored, with versioned image URLs and the instance's Powered by", async () => {
    const { id, botId } = await seedAppearance();
    await updateAppearance(admin, id, {
      proactive: { enabled: true, trigger: "idle", delaySeconds: 45 },
      texts: { en: { buttons: [{ label: "Docs", kind: "link", value: "https://acme.example/docs" }], legalUrl: "https://acme.example/legal" } },
    });
    await setAppearanceImage(admin, id, "avatar", { bytes: png(), type: "image/png" });
    const config = await publicConfig(id, "en-GB");
    expect(config).toMatchObject({
      appearanceId: id,
      language: "en",
      languages: ["es", "en"],
      theme: "auto",
      style: { accent: "#5b5bd6", radius: "lg", position: "right" },
      brand: { name: "Acme", avatarUrl: `http://localhost:3000/appearance-images/${id}/avatar?v=1` },
      texts: {
        title: "Acme",
        legalUrl: "https://acme.example/legal",
        proactiveMessage: defaultTexts.en.proactiveMessage,
        buttons: [{ label: "Docs", kind: "link", value: "https://acme.example/docs" }],
      },
      proactive: { enabled: true, trigger: "idle", delaySeconds: 45 },
      poweredBy: { show: true, label: (await getDefaultBranding(admin)).name },
      feedbackEnabled: false,
    });
    expect(config?.brand).not.toHaveProperty("logoUrl");
    expect(config?.imageHosts).toEqual([]);
    await updateAgentConfig(admin, botId, { imageHosts: ["img.acme.example"] });
    expect((await publicConfig(id, "en"))?.imageHosts).toEqual(["img.acme.example"]);
    await setBotFeedbackEnabled(admin, botId, true);
    expect((await publicConfig(id, "en"))?.feedbackEnabled).toBe(true);
    expect((await publicConfig(id, "fr"))?.language).toBe("es");
    expect(await publicConfig(randomUUID(), "es")).toBeNull();
    expect(await publicConfig("not-a-uuid", "es")).toBeNull();
    expect(config).not.toHaveProperty("conversationPersistence");
    await updateAppearance(admin, id, { conversationPersistence: true });
    expect((await publicConfig(id, "en"))?.conversationPersistence).toEqual({ days: 30 });
  });

  it("never carries the bot, the client, the domains or the prompt", async () => {
    const { id, botId, clientId } = await seedAppearance({ domains: ["private-domain.example"] });
    const json = JSON.stringify(await publicConfig(id, "es"));
    for (const secret of [botId, clientId, "private-domain.example", "openai/gpt-5.5", "systemPrompt"]) expect(json).not.toContain(secret);
  });

  it("gives the snippet of an appearance, and only for a uuid", async () => {
    const { id } = await seedAppearance();
    expect(embedSnippet(id)).toBe(`<script src="http://localhost:3000/widget.js" data-appearance="${id}" async></script>`);
    expect(() => embedSnippet('x" onload="alert(1)')).toThrow(NotFoundError);
  });
});

describe("appearances: reads for agent and publication", () => {
  it("conversationPersistenceOf gives the token lifetime only when persistence is enabled", async () => {
    const off = await seedAppearance();
    const on = await seedAppearance({ conversationPersistence: true });
    expect(await conversationPersistenceOf(off.id)).toBeNull();
    expect(await conversationPersistenceOf(on.id)).toEqual({ days: 30 });
    expect(await conversationPersistenceOf(randomUUID())).toBeNull();
    expect(await conversationPersistenceOf("not-a-uuid")).toBeNull();
  });

  it("brandFor gives the appearance's name and the fitted language, and null for an unknown id", async () => {
    const { id } = await seedAppearance({ name: "Acme Shop" });
    expect(await brandFor(id, "en-GB")).toEqual({ brandName: "Acme Shop", language: "en" });
    expect(await brandFor(id, "fr")).toEqual({ brandName: "Acme Shop", language: "es" });
    expect(await brandFor(id, 42)).toEqual({ brandName: "Acme Shop", language: "es" });
    expect(await brandFor(randomUUID(), "es")).toBeNull();
    expect(await brandFor("not-a-uuid", "es")).toBeNull();
  });

  it("statusMessages gives the stored texts of the fitted language with the owning bot and client", async () => {
    const { id, botId, clientId } = await seedAppearance();
    await updateAppearance(admin, id, {
      texts: { en: { statusPaused: "Back on Monday.", statusLimit: "Too busy." }, es: { statusUnavailable: "Cerrado por obras." } },
    });
    expect(await statusMessages(id, "en-GB")).toEqual({
      botId,
      clientId,
      language: "en",
      messages: { paused: "Back on Monday.", unavailable: defaultTexts.en.stored.statusUnavailable, limit_reached: "Too busy." },
    });
    expect(await statusMessages(id, "fr")).toMatchObject({
      language: "es",
      messages: { paused: defaultTexts.es.stored.statusPaused, unavailable: "Cerrado por obras.", limit_reached: defaultTexts.es.stored.statusLimit },
    });
  });

  it("statusMessages falls back to the default text of that language when the stored one is empty", async () => {
    const { id } = await seedAppearance();
    await updateAppearance(admin, id, { texts: { en: { statusPaused: "", statusUnavailable: "   ", statusLimit: "" } } });
    expect((await statusMessages(id, "en"))?.messages).toEqual({
      paused: defaultTexts.en.stored.statusPaused,
      unavailable: defaultTexts.en.stored.statusUnavailable,
      limit_reached: defaultTexts.en.stored.statusLimit,
    });
  });

  it("statusMessages answers null for an unknown or malformed id", async () => {
    expect(await statusMessages(randomUUID(), "es")).toBeNull();
    expect(await statusMessages("not-a-uuid", "es")).toBeNull();
  });
});

describe("appearances: listing", () => {
  it("lists a bot's appearances newest first, one page at a time", async () => {
    const { botId } = await seed();
    const ids: string[] = [];
    for (const name of ["One", "Two", "Three"]) ids.push((await createAppearance(admin, botId, { ...style, name })).id);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listAppearances(admin, { botId, limit: 2, cursor });
      expect(page.total).toBe(3);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(ids.toReversed());
    const [first] = (await listAppearances(admin, { botId, limit: 1 })).items;
    expect(Object.keys(first ?? {}).toSorted()).toEqual(["accent", "botId", "createdAt", "domains", "id", "name"]);
  });

  it("gives a client user an empty page for another client's bot, like a bot without appearances", async () => {
    const own = await seed();
    const other = await seedAppearance();
    const foreign = await listAppearances(own.client, { botId: other.botId, limit: 10 });
    const none = await listAppearances(own.client, { botId: own.botId, limit: 10 });
    expect(foreign).toEqual({ items: [], nextCursor: null, total: 0 });
    expect(none).toEqual(foreign);
    expect(await listAppearances(own.client, { botId: "not-a-uuid", limit: 10 })).toEqual(foreign);
    expect((await listAppearances(admin, { botId: other.botId, limit: 10 })).total).toBe(1);
  });

  it("does not let another client replay a cursor", async () => {
    const [a, b] = [await seed(), await seed()];
    for (const { botId } of [a, a, b, b]) await createAppearance(admin, botId, style);
    const first = await listAppearances(a.client, { botId: a.botId, limit: 1 });
    expect(first.nextCursor).not.toBeNull();
    await expect(listAppearances(b.client, { botId: b.botId, limit: 1, cursor: first.nextCursor ?? undefined })).rejects.toThrow(InvalidCursorError);
  });

  it("contactNotice gives the stored notice of the fitted language, with the privacy link of that language when there is one", async () => {
    const { id } = await seedAppearance();
    await updateAppearance(admin, id, {
      texts: {
        en: { contactNotice: "We only use it to reply.", privacyUrl: "https://acme.example/privacy" },
        es: { contactNotice: "Solo lo usamos para responderte." },
      },
    });
    expect(await contactNotice(id, "en-GB")).toEqual({ language: "en", text: "We only use it to reply.", privacyUrl: "https://acme.example/privacy" });
    expect(await contactNotice(id, "es")).toEqual({ language: "es", text: "Solo lo usamos para responderte." });
    expect(await contactNotice(id, "fr")).toMatchObject({ language: "es" });
  });

  it("contactNotice falls back to the default text of that language when the stored one is empty, never to an empty text", async () => {
    const { id } = await seedAppearance();
    await updateAppearance(admin, id, { texts: { en: { contactNotice: "   " }, es: { contactNotice: "" } } });
    expect(await contactNotice(id, "en")).toEqual({ language: "en", text: defaultTexts.en.stored.contactNotice });
    expect(await contactNotice(id, "es")).toEqual({ language: "es", text: defaultTexts.es.stored.contactNotice });
  });

  it("contactNotice answers null for an unknown or malformed id", async () => {
    expect(await contactNotice(randomUUID(), "es")).toBeNull();
    expect(await contactNotice("not-a-uuid", "es")).toBeNull();
  });
});

/** The texts column as stored, without the defaults `getAppearance` fills in. */
const storedTexts = async (id: string) =>
  (await getDb().select({ texts: appAppearances.texts }).from(appAppearances).where(eq(appAppearances.id, id)))[0]?.texts;

describe("appearances: the bot's languages (APP-D1)", () => {

  it("stores on create Spanish and English and only the other languages whose texts it is given; the rest read their defaults", async () => {
    const { id, botId } = await seedAppearance({ texts: { fr: { welcome: "Bienvenue chez Acme" } } });
    expect(await storedTexts(id)).toEqual({
      es: defaultTexts.es.stored,
      en: defaultTexts.en.stored,
      fr: { ...defaultTexts.fr.stored, welcome: "Bienvenue chez Acme" },
    });
    await setBotLanguages(admin, botId, { languages: ["es", "en", "fr"], defaultLanguage: "es" });
    expect((await get(id)).texts).toEqual({
      es: defaultTexts.es.stored,
      en: defaultTexts.en.stored,
      fr: { ...defaultTexts.fr.stored, welcome: "Bienvenue chez Acme" },
    });
  });

  it("does not store another language whose texts are sent unchanged from its defaults, so it keeps following them", async () => {
    const { id } = await seedAppearance({ texts: { it: { ...defaultTexts.it.stored }, en: { welcome: "Hello from Acme" } } });
    expect(Object.keys((await storedTexts(id)) ?? {}).toSorted()).toEqual(["en", "es"]);
    await updateAppearance(admin, id, { texts: { es: { ...defaultTexts.es.stored }, fr: { welcome: defaultTexts.fr.stored.welcome } } });
    expect(Object.keys((await storedTexts(id)) ?? {}).toSorted()).toEqual(["en", "es"]);
    // The editor posts the launcher label and the input placeholder empty when nobody touched them.
    await updateAppearance(admin, id, { texts: { de: { launcherLabel: "", inputPlaceholder: " " } } });
    expect(Object.keys((await storedTexts(id)) ?? {}).toSorted()).toEqual(["en", "es"]);
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("keeps Spanish and English whole on create and on every update, even for a bot that offers neither, so the previous release can read them", async () => {
    const { botId, client } = await seed();
    await setBotLanguages(admin, botId, { languages: ["fr", "de"], defaultLanguage: "fr" });
    const { id } = await createAppearance(admin, botId, { ...style, texts: { fr: { welcome: "Bienvenue" } } });
    await updateAppearance(client, id, { texts: { de: { welcome: "Willkommen" }, fr: { aiNotice: "Vous parlez à une IA." } } });
    await updateAppearance(admin, id, { name: "Acme FR" });
    const stored = await storedTexts(id);
    // Whole: every field of the schema, as the previous release's editor and mergeTexts expect.
    expect(langTextsSchema.parse(stored?.es)).toEqual(defaultTexts.es.stored);
    expect(langTextsSchema.parse(stored?.en)).toEqual(defaultTexts.en.stored);
    expect(stored?.de?.welcome).toBe("Willkommen");
    expect(Object.keys((await get(id)).texts)).toEqual(["fr", "de"]);
  });

  it("gives the editor the bot's languages, the default first, each with its texts, stored or default", async () => {
    const { id, botId } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: ["es", "en", "fr"], defaultLanguage: "fr" });
    const appearance = await get(id);
    expect(appearance.languages).toEqual(["fr", "es", "en"]);
    expect(Object.keys(appearance.texts)).toEqual(["fr", "es", "en"]);
    expect(appearance.texts.fr).toEqual(defaultTexts.fr.stored);
  });

  it("keeps the saved texts of a language that is turned off, and shows them again when it is turned back on", async () => {
    const { id, botId, client } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    await updateAppearance(client, id, { texts: { fr: { welcome: "Bonjour de la part d’Acme" } } });
    await setBotLanguages(admin, botId, { languages: ["es"], defaultLanguage: "es" });
    expect(Object.keys((await get(id)).texts)).toEqual(["es"]);
    expect((await publicConfig(id, "fr"))?.language).toBe("es");
    // Saving the active languages leaves the inactive one as it was.
    await updateAppearance(client, id, { texts: { es: { welcome: "Hola de Acme" } } });
    expect((await storedTexts(id))?.fr?.welcome).toBe("Bonjour de la part d’Acme");
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    expect((await get(id)).texts.fr?.welcome).toBe("Bonjour de la part d’Acme");
    expect((await publicConfig(id, "fr-FR"))?.texts.welcome).toBe("Bonjour de la part d’Acme");
  });

  it("stores the launcher label and the input placeholder of a language and serves them to the widget", async () => {
    const { id, botId } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    await updateAppearance(admin, id, { texts: { fr: { launcherLabel: " Ouvrir le chat d’Acme ", inputPlaceholder: "Posez votre question" } } });
    expect((await storedTexts(id))?.fr).toMatchObject({ launcherLabel: "Ouvrir le chat d’Acme", inputPlaceholder: "Posez votre question" });
    expect((await get(id)).texts.fr).toMatchObject({ launcherLabel: "Ouvrir le chat d’Acme", inputPlaceholder: "Posez votre question" });
    expect((await publicConfig(id, "fr"))?.texts).toMatchObject({ launcherLabel: "Ouvrir le chat d’Acme", inputPlaceholder: "Posez votre question" });
    // Emptied again, the widget gets the defaults back.
    await updateAppearance(admin, id, { texts: { fr: { launcherLabel: "", inputPlaceholder: "" } } });
    // The default is chosen when read, never copied to the row.
    expect((await storedTexts(id))?.fr).toMatchObject({ launcherLabel: "", inputPlaceholder: "" });
    expect((await publicConfig(id, "fr"))?.texts).toMatchObject({
      launcherLabel: defaultTexts.fr.launcherLabel,
      inputPlaceholder: defaultTexts.fr.inputPlaceholder,
    });
  });

  it("keeps the default launcher label, input placeholder and proactive message of texts saved before they were stored, and saving them unchanged changes nothing", async () => {
    const { id } = await seedAppearance();
    const { launcherLabel: _label, inputPlaceholder: _placeholder, proactiveMessage: _message, ...legacyEs } = {
      ...defaultTexts.es.stored,
      welcome: "Hola de Acme",
    };
    const { launcherLabel: _l, inputPlaceholder: _p, proactiveMessage: _m, ...legacyEn } = defaultTexts.en.stored;
    await getDb().update(appAppearances).set({ texts: { es: legacyEs, en: legacyEn } as AppearanceTexts }).where(eq(appAppearances.id, id));
    expect((await get(id)).texts.es).toEqual({ ...legacyEs, launcherLabel: "", inputPlaceholder: "", proactiveMessage: "" });
    expect((await publicConfig(id, "es"))?.texts).toMatchObject({
      welcome: "Hola de Acme",
      launcherLabel: defaultTexts.es.launcherLabel,
      inputPlaceholder: defaultTexts.es.inputPlaceholder,
      proactiveMessage: defaultTexts.es.proactiveMessage,
    });
    // The editor posts every field, the three new ones empty: nothing changed, so nothing is written or recorded.
    await updateAppearance(admin, id, {
      texts: { es: { ...legacyEs, launcherLabel: "", inputPlaceholder: "", proactiveMessage: "" } },
    });
    expect(await storedTexts(id)).toEqual({ es: legacyEs, en: legacyEn });
    expect(await actionsOf(id)).toEqual(["appearance.create"]);
  });

  it("stores the proactive message of a language and serves it, falling back to the shipped text when emptied", async () => {
    const { id, botId } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    await updateAppearance(admin, id, { texts: { fr: { proactiveMessage: " Besoin d’un coup de main ? " } } });
    expect((await storedTexts(id))?.fr).toMatchObject({ proactiveMessage: "Besoin d’un coup de main ?" });
    expect((await publicConfig(id, "fr"))?.texts.proactiveMessage).toBe("Besoin d’un coup de main ?");
    await updateAppearance(admin, id, { texts: { fr: { proactiveMessage: "" } } });
    expect((await storedTexts(id))?.fr).toMatchObject({ proactiveMessage: "" });
    expect((await publicConfig(id, "fr"))?.texts.proactiveMessage).toBe(defaultTexts.fr.proactiveMessage);
  });

  it("fits /config's candidates to the bot's languages: the first that fits, else the bot's default", async () => {
    const { id, botId } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: ["es", "en", "fr"], defaultLanguage: "es" });
    const french = await publicConfig(id, "fr-FR,en-US");
    expect(french).toMatchObject({
      language: "fr",
      languages: ["es", "en", "fr"],
      texts: { launcherLabel: defaultTexts.fr.launcherLabel, welcome: defaultTexts.fr.stored.welcome, aiNotice: defaultTexts.fr.stored.aiNotice },
    });
    await setBotLanguages(admin, botId, { languages: ["es", "en"], defaultLanguage: "en" });
    expect(await publicConfig(id, "de,it")).toMatchObject({ language: "en", languages: ["en", "es"] });
    expect((await publicConfig(id, ""))?.language).toBe("en");
  });

  it("answers brandFor, statusMessages and contactNotice in the language the bot fits, the same one /config chose", async () => {
    const { id, botId } = await seedAppearance({ name: "Acme Shop" });
    await setBotLanguages(admin, botId, { languages: ["es", "en", "de"], defaultLanguage: "de" });
    for (const requested of ["ja,fr", "de-AT", "en-GB,de", 7]) {
      const chosen = (await publicConfig(id, typeof requested === "string" ? requested : ""))?.language;
      expect((await brandFor(id, requested))?.language).toBe(chosen);
      expect((await statusMessages(id, requested))?.language).toBe(chosen);
      expect((await contactNotice(id, requested))?.language).toBe(chosen);
    }
    expect(await statusMessages(id, "ja")).toMatchObject({ language: "de", messages: { paused: defaultTexts.de.stored.statusPaused } });
  });

  it("never gives an empty status message or contact notice in any language of the catalogue", async () => {
    const { id, botId } = await seedAppearance();
    await setBotLanguages(admin, botId, { languages: [...VISITOR_LANGUAGES], defaultLanguage: "es" });
    // Even with every stored text emptied where the editor allows it.
    await updateAppearance(admin, id, {
      texts: Object.fromEntries(VISITOR_LANGUAGES.map((language) => [language, { contactNotice: "", statusPaused: " ", statusUnavailable: "", statusLimit: "" }])),
    });
    for (const language of VISITOR_LANGUAGES) {
      const status = await statusMessages(id, language);
      expect(status?.language).toBe(language);
      expect(status?.messages).toEqual({
        paused: defaultTexts[language].stored.statusPaused,
        unavailable: defaultTexts[language].stored.statusUnavailable,
        limit_reached: defaultTexts[language].stored.statusLimit,
      });
      expect(await contactNotice(id, language)).toEqual({ language, text: defaultTexts[language].stored.contactNotice });
    }
  });
});

describe("appearancesOfBots", () => {
  it("gives each bot its newest appearances up to the limit, the same as listAppearances", async () => {
    const a = await seed();
    const b = await seed();
    const empty = await seed();
    const names = ["one", "two", "three"];
    for (const name of names) await createAppearance(admin, a.botId, { ...style, name });
    await createAppearance(admin, b.botId, { ...style, name: "solo" });

    const found = await appearancesOfBots(admin, { botIds: [a.botId, b.botId, empty.botId, randomUUID()], perBot: 2 });
    expect(Object.keys(found).toSorted()).toEqual([a.botId, b.botId].toSorted());
    expect(found[a.botId]?.map((appearance) => appearance.name)).toEqual(["three", "two"]);
    expect(found[b.botId]?.map((appearance) => appearance.name)).toEqual(["solo"]);
    for (const id of [a.botId, b.botId]) expect(found[id]).toEqual((await listAppearances(admin, { botId: id, limit: 2 })).items);
  });

  it("gives a client user only its own bots' appearances, whatever ids it names", async () => {
    const a = await seedAppearance({ name: "mine" });
    const b = await seedAppearance({ name: "theirs" });
    const found = await appearancesOfBots(a.client, { botIds: [a.botId, b.botId], perBot: 5 });
    expect(Object.keys(found)).toEqual([a.botId]);
    expect(found[a.botId]?.map((appearance) => appearance.name)).toEqual(["mine"]);
    expect(await appearancesOfBots(a.client, { botIds: [b.botId], perBot: 5 })).toEqual({});
  });

  it("answers nothing for no ids or a malformed one, and refuses bad limits and too many ids", async () => {
    expect(await appearancesOfBots(admin, { botIds: [], perBot: 5 })).toEqual({});
    expect(await appearancesOfBots(admin, { botIds: ["not-a-uuid"], perBot: 5 })).toEqual({});
    await expect(appearancesOfBots(admin, { botIds: [], perBot: 101 })).rejects.toThrow(InvalidInputError);
    await expect(appearancesOfBots(admin, { botIds: Array.from({ length: 201 }, () => randomUUID()), perBot: 5 })).rejects.toThrow(InvalidInputError);
  });
});
