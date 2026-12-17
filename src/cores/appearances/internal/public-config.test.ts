import { describe, expect, it } from "vitest";

import { fitLanguage, toPublicConfig, type PublicSource } from "./public-config";
import { defaultTexts, initialTexts, type LangTexts } from "./texts";

const ID = "0b9f2d6e-6a3c-4a49-8f3b-1c2d3e4f5a6b";
const PUBLIC_URL = "https://chat.example.net";
const DEFAULTS = { name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" };

const source = (change: Partial<PublicSource> = {}): PublicSource => ({
  id: ID,
  name: "Acme",
  accent: "#5b5bd6",
  theme: "dark",
  position: "left",
  radius: "lg",
  conversationPersistence: false,
  languages: ["es", "en"],
  defaultLanguage: "es",
  texts: initialTexts(),
  proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
  poweredBy: { mode: "inherit", name: null, url: null },
  imageVersions: { logo: null, avatar: null },
  imageHosts: [],
  feedbackEnabled: false,
  ...change,
});

describe("fitLanguage", () => {
  const esEn = { languages: ["es", "en"], defaultLanguage: "es" } as const;

  it.each([
    ["es", "es"],
    ["en", "en"],
    ["en-GB", "en"],
    ["EN_us", "en"],
    ["es-419", "es"],
    [" en ", "en"],
    ["fr", "es"],
    ["", "es"],
    ["zz-en", "es"],
    [undefined, "es"],
    [42, "es"],
    [["en"], "es"],
  ])("a single value: %j fits %s", (requested, fitted) => {
    expect(fitLanguage(requested, esEn)).toBe(fitted);
  });

  const esEnFr = { languages: ["es", "en", "fr"], defaultLanguage: "es" } as const;

  it.each([
    // The page's language first, then the browser's, in order: the first one that fits wins.
    ["fr-FR,en-US", "fr"],
    ["ja,fr-FR,en", "fr"],
    ["de, it ,en_GB", "en"],
    // A candidate with a region beats a later exact one: order is preference.
    ["fr-CA,en", "fr"],
    ["ja,ko", "es"],
    [",,en", "en"],
    [" , fr", "fr"],
  ])("candidates: %j fits %s", (requested, fitted) => {
    expect(fitLanguage(requested, esEnFr)).toBe(fitted);
  });

  it("falls back to the bot's default, not to the first language or a fixed one", () => {
    expect(fitLanguage("de,it", { languages: ["en", "es"], defaultLanguage: "en" })).toBe("en");
    expect(fitLanguage("ja", { languages: ["it", "pt"], defaultLanguage: "it" })).toBe("it");
  });

  it("only offers active languages, even when the request names another of the catalogue", () => {
    expect(fitLanguage("de-DE,fr", { languages: ["es", "fr"], defaultLanguage: "es" })).toBe("fr");
  });

  it("reads only the first 8 candidates and skips the ones over 35 characters", () => {
    const eight = Array.from({ length: 8 }, () => "ja").join(",");
    expect(fitLanguage(`${eight},fr`, esEnFr)).toBe("es");
    expect(fitLanguage(`ja,ja,ja,ja,ja,ja,ja,fr`, esEnFr)).toBe("fr");
    expect(fitLanguage(`fr-${"x".repeat(33)},en`, esEnFr)).toBe("en");
    expect(fitLanguage(`fr-${"x".repeat(32)},en`, esEnFr)).toBe("fr");
  });

  it("does not choke on a huge request", () => {
    expect(fitLanguage(`${"x".repeat(100_000)},${"ja,".repeat(10_000)}fr`, esEnFr)).toBe("es");
  });
});

describe("toPublicConfig", () => {
  it("maps the stored values to the widget's configuration", () => {
    expect(toPublicConfig(source(), DEFAULTS, "en-US", PUBLIC_URL)).toEqual({
      appearanceId: ID,
      language: "en",
      languages: ["es", "en"],
      theme: "dark",
      style: { accent: "#5b5bd6", radius: "lg", position: "left" },
      brand: { name: "Acme" },
      texts: {
        launcherLabel: "Chat with us",
        title: "Acme",
        aiNotice: defaultTexts.en.stored.aiNotice,
        privacyFirstLayer: defaultTexts.en.stored.privacy,
        welcome: defaultTexts.en.stored.welcome,
        inputPlaceholder: "Type your message…",
        proactiveMessage: "Hi, need any help?",
        buttons: [],
      },
      imageHosts: [],
      feedbackEnabled: false,
      proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
      poweredBy: { show: true, label: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" },
    });
  });

  it("answers in the fitted language", () => {
    const config = toPublicConfig(source(), DEFAULTS, "es-MX", PUBLIC_URL);
    expect(config.language).toBe("es");
    expect(config.texts.welcome).toBe(defaultTexts.es.stored.welcome);
    expect(config.texts.launcherLabel).toBe("Chatea con nosotros");
  });

  it("adds absolute, versioned image URLs only for images that exist", () => {
    expect(toPublicConfig(source({ imageVersions: { logo: 3, avatar: null } }), DEFAULTS, "es", PUBLIC_URL).brand).toEqual({
      name: "Acme",
      logoUrl: `${PUBLIC_URL}/appearance-images/${ID}/logo?v=3`,
    });
    expect(toPublicConfig(source({ imageVersions: { logo: null, avatar: 1 } }), DEFAULTS, "es", PUBLIC_URL).brand).toEqual({
      name: "Acme",
      avatarUrl: `${PUBLIC_URL}/appearance-images/${ID}/avatar?v=1`,
    });
  });

  it("leaves out empty optional strings and keeps the links that are set", () => {
    const texts = initialTexts();
    texts.es.privacyUrl = "https://example.com/privacy";
    texts.es.buttons = [
      { label: "Pricing", kind: "message", value: "What does it cost?" },
      { label: "Docs", kind: "link", value: "https://example.com/docs" },
    ];
    const config = toPublicConfig(source({ texts }), DEFAULTS, "es", PUBLIC_URL);
    expect(config.texts.privacyUrl).toBe("https://example.com/privacy");
    expect("legalUrl" in config.texts).toBe(false);
    expect(config.texts.buttons).toEqual(texts.es.buttons);
    expect("subtitle" in config.texts).toBe(false);
    expect("density" in config.style).toBe(false);
  });

  it("lists the bot's languages as given (the default first) and fits the request to them", () => {
    const config = toPublicConfig(source({ languages: ["fr", "es", "en"], defaultLanguage: "fr" }), DEFAULTS, "de,ja", PUBLIC_URL);
    expect(config.language).toBe("fr");
    expect(config.languages).toEqual(["fr", "es", "en"]);
  });

  it("serves the default texts of an active language that has none stored, every one of them in that language", () => {
    const texts = { es: initialTexts().es };
    const config = toPublicConfig(source({ languages: ["es", "de"], texts }), DEFAULTS, "de-AT", PUBLIC_URL);
    expect(config.language).toBe("de");
    expect(config.texts).toEqual({
      launcherLabel: defaultTexts.de.launcherLabel,
      title: "Acme",
      aiNotice: defaultTexts.de.stored.aiNotice,
      privacyFirstLayer: defaultTexts.de.stored.privacy,
      welcome: defaultTexts.de.stored.welcome,
      inputPlaceholder: defaultTexts.de.inputPlaceholder,
      proactiveMessage: defaultTexts.de.proactiveMessage,
      buttons: [],
    });
  });

  it("serves the stored texts of a language over its defaults", () => {
    const texts = { it: { ...initialTexts().it, welcome: "Benvenuto da Acme" } };
    const config = toPublicConfig(source({ languages: ["es", "it"], texts }), DEFAULTS, "it", PUBLIC_URL);
    expect(config.texts.welcome).toBe("Benvenuto da Acme");
  });

  it("serves the proactive bubble configuration and the message per language, falling back to the shipped text", () => {
    const texts = initialTexts();
    texts.fr.proactiveMessage = "  Besoin d’aide ?  ";
    const config = toPublicConfig(
      source({ languages: ["es", "fr"], proactive: { enabled: true, trigger: "idle", delaySeconds: 45 }, texts }),
      DEFAULTS,
      "fr",
      PUBLIC_URL,
    );
    expect(config.proactive).toEqual({ enabled: true, trigger: "idle", delaySeconds: 45 });
    expect(config.texts.proactiveMessage).toBe("Besoin d’aide ?");
    expect(toPublicConfig(source({ languages: ["es", "de"], texts: { es: initialTexts().es } }), DEFAULTS, "de", PUBLIC_URL).texts.proactiveMessage).toBe(
      defaultTexts.de.proactiveMessage,
    );
    const blank = initialTexts();
    blank.es.proactiveMessage = "   ";
    expect(toPublicConfig(source({ texts: blank }), DEFAULTS, "es", PUBLIC_URL).texts.proactiveMessage).toBe(defaultTexts.es.proactiveMessage);
  });

  it("serves the launcher label and the input placeholder of the language, trimmed, or its defaults when empty", () => {
    const texts = initialTexts();
    texts.es.launcherLabel = "  Abrir el chat de Acme ";
    texts.es.inputPlaceholder = "Pregunta por una bici";
    texts.en.launcherLabel = "";
    texts.en.inputPlaceholder = "   ";
    const spanish = toPublicConfig(source({ texts }), DEFAULTS, "es", PUBLIC_URL).texts;
    expect([spanish.launcherLabel, spanish.inputPlaceholder]).toEqual(["Abrir el chat de Acme", "Pregunta por una bici"]);
    const english = toPublicConfig(source({ texts }), DEFAULTS, "en", PUBLIC_URL).texts;
    expect([english.launcherLabel, english.inputPlaceholder]).toEqual(["Chat with us", "Type your message…"]);
  });

  it("serves the defaults to a language saved before the launcher label and the input placeholder were stored", () => {
    const { launcherLabel: _label, inputPlaceholder: _placeholder, ...legacy } = { ...initialTexts().fr, welcome: "Bienvenue chez Acme" };
    const config = toPublicConfig(source({ languages: ["fr"], defaultLanguage: "fr", texts: { fr: legacy as LangTexts } }), DEFAULTS, "fr", PUBLIC_URL);
    expect(config.texts).toMatchObject({ welcome: "Bienvenue chez Acme", launcherLabel: "Discutez avec nous", inputPlaceholder: "Écrivez votre message…" });
  });

  it("never serves an empty AI notice or privacy layer", () => {
    const texts = initialTexts();
    texts.en.aiNotice = "  ";
    texts.en.privacy = "";
    const config = toPublicConfig(source({ texts }), DEFAULTS, "en", PUBLIC_URL);
    expect(config.texts.aiNotice).toBe(defaultTexts.en.stored.aiNotice);
    expect(config.texts.privacyFirstLayer).toBe(defaultTexts.en.stored.privacy);
  });

  it("resolves Powered by from its mode", () => {
    const poweredBy = (mode: "inherit" | "override" | "hide") =>
      toPublicConfig(source({ poweredBy: { mode, name: "Studio", url: "https://studio.example/" } }), DEFAULTS, "es", PUBLIC_URL).poweredBy;
    expect(poweredBy("inherit")).toEqual({ show: true, label: "BubbleChat", url: DEFAULTS.url });
    expect(poweredBy("override")).toEqual({ show: true, label: "Studio", url: "https://studio.example/" });
    expect(poweredBy("hide")).toEqual({ show: false });
  });

  it("includes the conversation persistence policy only when the appearance enables it", () => {
    const enabled = toPublicConfig(source({ conversationPersistence: true }), DEFAULTS, "es", PUBLIC_URL);
    expect(enabled.conversationPersistence).toEqual({ days: 30 });
    expect("conversationPersistence" in toPublicConfig(source(), DEFAULTS, "es", PUBLIC_URL)).toBe(false);
  });

  it("exposes nothing beyond the contract, whatever the source carries", () => {
    const rich = { ...source(), botId: "b", clientId: "c", domains: ["example.com"], systemPrompt: "secret", model: "openai/gpt-5.5" };
    const json = JSON.stringify(toPublicConfig(rich, DEFAULTS, "es", PUBLIC_URL));
    for (const leak of ["botId", "clientId", "example.com", "secret", "openai/gpt-5.5", "domains"]) expect(json).not.toContain(leak);
  });
});
