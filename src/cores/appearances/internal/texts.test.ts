import { describe, expect, it } from "vitest";

import { VISITOR_LANGUAGES } from "@/platform/i18n/visitor-languages";

import { defaultTexts, initialTexts, langTextsSchema, textsOf, textsPatchSchema, type LangTexts } from "./texts";

const valid = () => structuredClone(defaultTexts.es.stored);
const issues = (input: unknown) => {
  const result = langTextsSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => [issue.path.join("."), issue.message]);
};

describe("default texts", () => {
  it("pass their own validation in every language and are never empty where it matters", () => {
    for (const language of VISITOR_LANGUAGES) {
      expect(langTextsSchema.parse(defaultTexts[language].stored)).toEqual(defaultTexts[language].stored);
      expect(defaultTexts[language].stored.aiNotice.length).toBeGreaterThan(0);
      expect(defaultTexts[language].stored.privacy.length).toBeGreaterThan(0);
      expect(defaultTexts[language].launcherLabel.length).toBeGreaterThan(0);
      expect(defaultTexts[language].inputPlaceholder.length).toBeGreaterThan(0);
    }
  });

  it("exist in every language of the catalogue, each its own", () => {
    expect(Object.keys(defaultTexts).toSorted()).toEqual([...VISITOR_LANGUAGES].toSorted());
    expect(Object.keys(initialTexts()).toSorted()).toEqual([...VISITOR_LANGUAGES].toSorted());
    // No language copies another's text by mistake.
    for (const field of ["welcome", "aiNotice", "privacy", "contactNotice", "statusPaused", "statusUnavailable", "statusLimit"] as const) {
      expect(new Set(VISITOR_LANGUAGES.map((language) => defaultTexts[language].stored[field])).size).toBe(VISITOR_LANGUAGES.length);
    }
    expect(new Set(VISITOR_LANGUAGES.map((language) => defaultTexts[language].launcherLabel)).size).toBe(VISITOR_LANGUAGES.length);
    expect(new Set(VISITOR_LANGUAGES.map((language) => defaultTexts[language].inputPlaceholder)).size).toBe(VISITOR_LANGUAGES.length);
    expect(new Set(VISITOR_LANGUAGES.map((language) => defaultTexts[language].proactiveMessage)).size).toBe(VISITOR_LANGUAGES.length);
  });

  it("store the launcher label, the input placeholder and the proactive message empty, so a new appearance keeps following the shipped ones", () => {
    for (const language of VISITOR_LANGUAGES) {
      expect(defaultTexts[language].stored.launcherLabel).toBe("");
      expect(defaultTexts[language].stored.inputPlaceholder).toBe("");
      expect(defaultTexts[language].stored.proactiveMessage).toBe("");
    }
  });

  it("are what a language without stored texts reads, as a copy", () => {
    const stored = { ...initialTexts().es, welcome: "Hola desde Acme" };
    expect(textsOf({ es: stored }, "es")).toEqual(stored);
    const french = textsOf({ es: stored }, "fr");
    expect(french).toEqual(defaultTexts.fr.stored);
    french.buttons.push({ label: "x", kind: "message", value: "y" });
    expect(defaultTexts.fr.stored.buttons).toEqual([]);
  });

  it("complete a language saved before the launcher label, the input placeholder and the proactive message existed, with all empty", () => {
    const { launcherLabel: _label, inputPlaceholder: _placeholder, proactiveMessage: _message, ...legacy } = {
      ...initialTexts().es,
      welcome: "Hola desde Acme",
    };
    const read = textsOf({ es: legacy as LangTexts }, "es");
    expect(read).toEqual({ ...legacy, launcherLabel: "", inputPlaceholder: "", proactiveMessage: "" });
    expect(langTextsSchema.parse(read)).toEqual(read);
  });

  it("start every appearance from copies that share nothing", () => {
    const [one, two] = [initialTexts(), initialTexts()];
    one.es.buttons.push({ label: "x", kind: "message", value: "y" });
    one.es.aiNotice = "changed";
    expect(two.es.buttons).toEqual([]);
    expect(two.es.aiNotice).toBe(defaultTexts.es.stored.aiNotice);
    expect(defaultTexts.es.stored.buttons).toEqual([]);
  });
});

describe("texts validation", () => {
  it("trims and normalizes links", () => {
    const parsed = langTextsSchema.parse({
      ...valid(),
      welcome: "  Hello  ",
      privacyUrl: " https://example.com/privacy ",
      buttons: [{ label: " Docs ", kind: "link", value: "https://example.com" }],
    });
    expect(parsed.welcome).toBe("Hello");
    expect(parsed.privacyUrl).toBe("https://example.com/privacy");
    expect(parsed.buttons).toEqual([{ label: "Docs", kind: "link", value: "https://example.com/" }]);
  });

  it("never accepts an empty AI notice or privacy layer", () => {
    expect(issues({ ...valid(), aiNotice: "   " })).toEqual([["aiNotice", "required"]]);
    expect(issues({ ...valid(), privacy: "" })).toEqual([["privacy", "required"]]);
  });

  it.each([
    ["http://example.com", "invalid"],
    ["javascript:alert(1)", "invalid"],
    ["//example.com", "invalid"],
    ["https://user:pw@example.com", "invalid"],
    ["example.com", "invalid"],
    [`https://example.com/${"a".repeat(2048)}`, "too_long"],
  ])("rejects the link %j in the privacy URL, the legal URL and a link button", (url, code) => {
    expect(issues({ ...valid(), privacyUrl: url })).toEqual([["privacyUrl", code]]);
    expect(issues({ ...valid(), legalUrl: url })).toEqual([["legalUrl", code]]);
    expect(issues({ ...valid(), buttons: [{ label: "L", kind: "link", value: url }] })).toEqual([["buttons.0.value", code]]);
  });

  it("allows a message button with any text but at most 6 buttons", () => {
    const button = { label: "Hi", kind: "message", value: "http://not-a-link is fine as a message" };
    expect(issues({ ...valid(), buttons: [button] })).toEqual([]);
    expect(issues({ ...valid(), buttons: Array.from({ length: 6 }, () => button) })).toEqual([]);
    expect(issues({ ...valid(), buttons: Array.from({ length: 7 }, () => button) })).toEqual([["buttons", "too_many"]]);
    expect(issues({ ...valid(), buttons: [{ label: "", kind: "message", value: "x" }] })).toEqual([["buttons.0.label", "required"]]);
    expect(issues({ ...valid(), buttons: [{ label: "x", kind: "email", value: "x" }] }).length).toBe(1);
  });

  it("bounds every text", () => {
    expect(issues({ ...valid(), welcome: "x".repeat(501) })).toEqual([["welcome", "too_long"]]);
    expect(issues({ ...valid(), aiNotice: "x".repeat(401) })).toEqual([["aiNotice", "too_long"]]);
    expect(issues({ ...valid(), privacy: "x".repeat(1501) })).toEqual([["privacy", "too_long"]]);
    expect(issues({ ...valid(), statusLimit: "x".repeat(301) })).toEqual([["statusLimit", "too_long"]]);
    expect(issues({ ...valid(), launcherLabel: "x".repeat(81) })).toEqual([["launcherLabel", "too_long"]]);
    expect(issues({ ...valid(), inputPlaceholder: "x".repeat(81) })).toEqual([["inputPlaceholder", "too_long"]]);
    expect(issues({ ...valid(), proactiveMessage: "x".repeat(201) })).toEqual([["proactiveMessage", "too_long"]]);
    expect(issues({ ...valid(), launcherLabel: "x".repeat(80), inputPlaceholder: "", proactiveMessage: "" })).toEqual([]);
    expect(issues({ ...valid(), proactiveMessage: "x".repeat(200) })).toEqual([]);
    expect(langTextsSchema.parse({ ...valid(), proactiveMessage: "  Hola  " }).proactiveMessage).toBe("Hola");
  });

  it("rejects unknown fields and, in a patch, languages outside the catalogue", () => {
    expect(issues({ ...valid(), systemPrompt: "x" }).length).toBe(1);
    expect(textsPatchSchema.safeParse({ ja: { welcome: "x" } }).success).toBe(false);
    expect(textsPatchSchema.safeParse({ "fr-FR": { welcome: "x" } }).success).toBe(false);
    expect(textsPatchSchema.safeParse({ es: { welcome: "x", model: "y" } }).success).toBe(false);
  });

  it("a patch may name only some fields, and reports errors by language and field", () => {
    expect(textsPatchSchema.parse({ es: { welcome: " Hola " } })).toEqual({ es: { welcome: "Hola" } });
    expect(textsPatchSchema.parse({ fr: { welcome: "Salut" }, it: { welcome: "Ciao" } })).toEqual({ fr: { welcome: "Salut" }, it: { welcome: "Ciao" } });
    const result = textsPatchSchema.safeParse({ en: { aiNotice: "" } });
    expect(result.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["en.aiNotice", "required"]]);
  });
});
