import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { listAppearances, updateAppearance } from "@/cores/appearances";
import { getBot, setBotLanguages } from "@/cores/bots";
import { closeDb, runMigrations } from "@/platform/db";

import { admin, seedBot, signedIn } from "../../contacts/_test-kit";
import AppearancePage from "./appearances/[appearanceId]/page";
import NewAppearancePage from "./appearances/new/page";
import ContactFormPage from "./contact-form/page";
import { languagesAction } from "./languages-actions";
import BotPage from "./page";

let current: ScopeResult;

// The pages and the action run with the real guards and cores: only who is asking, the locale and the shell around them are replaced.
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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en", getBrand: async () => ({ name: "BubbleChat", accent: null }) }));
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const post = (languages: string[], defaultLanguage: string) => {
  const data = new FormData();
  for (const language of languages) data.append("languages", language);
  data.set("defaultLanguage", defaultLanguage);
  return data;
};
const languagesOf = async (botId: string) => {
  const bot = await getBot(admin, botId);
  return { languages: bot?.languages, defaultLanguage: bot?.defaultLanguage };
};
const settingsTab = async (botId: string) =>
  renderToStaticMarkup(await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "settings" }) }));
const appearancePage = async (botId: string, appearanceId: string) =>
  renderToStaticMarkup(await AppearancePage({ params: Promise.resolve({ id: botId, appearanceId }) }));
/** The editor's language tabs, by their names, in the order they show. */
const tabsOf = (html: string) => [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((match) => match[1]);

describe("languagesAction", () => {
  it("saves the admin's choice and says so", async () => {
    const { botId } = await seedBot();
    expect(await languagesAction(botId, {}, post(["it", "es", "fr"], "fr"))).toEqual({ notice: { tone: "success", text: "Languages saved." } });
    expect(await languagesOf(botId)).toEqual({ languages: ["fr", "es", "it"], defaultLanguage: "fr" });
  });

  it("gives back what was sent and the error of each field, and changes nothing", async () => {
    const { botId } = await seedBot();
    expect(await languagesAction(botId, {}, post(["es", "en"], "fr"))).toEqual({
      typed: { languages: ["es", "en"], defaultLanguage: "fr" },
      errors: { defaultLanguage: "The default must be one of the ticked languages: choose another." },
    });
    expect((await languagesAction(botId, {}, post([], ""))).errors).toEqual({ languages: "Tick at least one language.", defaultLanguage: "Choose the default language." });
    expect(await languagesOf(botId)).toEqual({ languages: ["es", "en"], defaultLanguage: "es" });
  });

  it("is the admin's alone: a client user gets a 404 and nothing changes, even for its own bot", async () => {
    const { botId, client } = await seedBot();
    current = signedIn(client);
    await expect(languagesAction(botId, {}, post(["fr"], "fr"))).rejects.toThrow("not-found");
    current = signedIn(admin);
    expect(await languagesOf(botId)).toEqual({ languages: ["es", "en"], defaultLanguage: "es" });
  });
});

describe("the Idiomas card", () => {
  it("is on the admin's Ajustes tab, one box per language of the catalogue and the bot's ticked", async () => {
    const { botId } = await seedBot();
    await setBotLanguages(admin, botId, { languages: ["es", "en", "de"], defaultLanguage: "de" });
    const html = await settingsTab(botId);
    expect(html).toContain("Widget languages");
    const boxes = [...html.matchAll(/<input[^>]*name="languages"[^>]*>/g)].map(([tag]) => [/value="(\w+)"/.exec(tag)?.[1], tag.includes("checked")]);
    expect(boxes).toEqual([
      ["es", true],
      ["en", true],
      ["fr", false],
      ["pt", false],
      ["de", true],
      ["it", false],
    ]);
    expect(html).toMatch(/<option value="de" selected="">German<\/option>/);
  });

  it("is never on a client user's page, which has no Ajustes tab", async () => {
    const { botId, client } = await seedBot();
    current = signedIn(client);
    const html = await settingsTab(botId);
    expect(html).not.toContain("Widget languages");
    expect(html).not.toContain('name="languages"');
  });
});

describe("the editors' language tabs", () => {
  it("show one tab per language the bot offers, the default first, to the client user too, and only those", async () => {
    const { botId, appearanceId, client } = await seedBot();
    await setBotLanguages(admin, botId, { languages: ["es", "en", "fr"], defaultLanguage: "fr" });
    current = signedIn(client);
    const html = await appearancePage(botId, appearanceId);
    expect(tabsOf(html)).toEqual(["French", "Spanish", "English"]);
    // The French tab shows the default French texts until they are saved.
    expect(html).toContain("Vous échangez avec un assistant d’intelligence artificielle, pas avec une personne.");
  });

  it("hide a language the bot stops offering and show its saved texts again when it offers it back", async () => {
    const { botId, appearanceId } = await seedBot();
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    await updateAppearance(admin, appearanceId, { texts: { fr: { welcome: "Bienvenue chez Acme" } } });
    await setBotLanguages(admin, botId, { languages: ["es"], defaultLanguage: "es" });
    const without = await appearancePage(botId, appearanceId);
    expect(tabsOf(without)).toEqual(["Spanish"]);
    expect(without).not.toContain("Bienvenue chez Acme");
    await setBotLanguages(admin, botId, { languages: ["es", "fr"], defaultLanguage: "es" });
    const back = await appearancePage(botId, appearanceId);
    expect(tabsOf(back)).toEqual(["Spanish", "French"]);
    expect(back).toContain("Bienvenue chez Acme");
  });

  it("start a new appearance with a tab per language the bot offers, with its default texts", async () => {
    const { botId } = await seedBot();
    await setBotLanguages(admin, botId, { languages: ["en", "it"], defaultLanguage: "it" });
    const html = renderToStaticMarkup(await NewAppearancePage({ params: Promise.resolve({ id: botId }) }));
    expect(tabsOf(html)).toEqual(["Italian", "English"]);
    expect(html).toContain("Stai parlando con un assistente di intelligenza artificiale, non con una persona.");
    expect((await listAppearances(admin, { botId, limit: 10 })).total).toBe(1);
  });

  it("ask the contact form for Spanish and English labels always, plus each other language the bot offers", async () => {
    const { botId } = await seedBot();
    const labelInputs = async () =>
      [...renderToStaticMarkup(await ContactFormPage({ params: Promise.resolve({ id: botId }) })).matchAll(/name="fields\.0\.labels\.(\w+)"/g)].map((match) => match[1]);
    expect(await labelInputs()).toEqual(["es", "en"]);
    await setBotLanguages(admin, botId, { languages: ["pt", "de"], defaultLanguage: "pt" });
    expect(await labelInputs()).toEqual(["es", "en", "pt", "de"]);
  });
});