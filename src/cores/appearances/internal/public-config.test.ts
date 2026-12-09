import { describe, expect, it } from "vitest";

import { fitLanguage, toPublicConfig, type PublicSource } from "./public-config";
import { defaultTexts, initialTexts } from "./texts";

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
  languages: ["es", "en"],
  texts: initialTexts(),
  poweredBy: { mode: "inherit", name: null, url: null },
  imageVersions: { logo: null, avatar: null },
  ...change,
});

describe("fitLanguage", () => {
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
  ])("%j fits %s", (requested, fitted) => {
    expect(fitLanguage(requested, ["es", "en"])).toBe(fitted);
  });

  it("falls back to the first language of the appearance, not a fixed one", () => {
    expect(fitLanguage("fr", ["en", "es"])).toBe("en");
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
        buttons: [],
      },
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

  it("exposes nothing beyond the contract, whatever the source carries", () => {
    const rich = { ...source(), botId: "b", clientId: "c", domains: ["example.com"], systemPrompt: "secret", model: "openai/gpt-5.5" };
    const json = JSON.stringify(toPublicConfig(rich, DEFAULTS, "es", PUBLIC_URL));
    for (const leak of ["botId", "clientId", "example.com", "secret", "openai/gpt-5.5", "domains"]) expect(json).not.toContain(leak);
  });
});
