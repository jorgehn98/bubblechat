import { describe, expect, it } from "vitest";

import { defaultTexts, initialTexts, langTextsSchema, LANGUAGES, textsPatchSchema } from "./texts";

const valid = () => structuredClone(defaultTexts.es.stored);
const issues = (input: unknown) => {
  const result = langTextsSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => [issue.path.join("."), issue.message]);
};

describe("default texts", () => {
  it("pass their own validation in every language and are never empty where it matters", () => {
    for (const language of LANGUAGES) {
      expect(langTextsSchema.parse(defaultTexts[language].stored)).toEqual(defaultTexts[language].stored);
      expect(defaultTexts[language].stored.aiNotice.length).toBeGreaterThan(0);
      expect(defaultTexts[language].stored.privacy.length).toBeGreaterThan(0);
      expect(defaultTexts[language].launcherLabel.length).toBeGreaterThan(0);
      expect(defaultTexts[language].inputPlaceholder.length).toBeGreaterThan(0);
    }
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
  });

  it("rejects unknown fields and, in a patch, unknown languages", () => {
    expect(issues({ ...valid(), systemPrompt: "x" }).length).toBe(1);
    expect(textsPatchSchema.safeParse({ fr: { welcome: "x" } }).success).toBe(false);
    expect(textsPatchSchema.safeParse({ es: { welcome: "x", model: "y" } }).success).toBe(false);
  });

  it("a patch may name only some fields, and reports errors by language and field", () => {
    expect(textsPatchSchema.parse({ es: { welcome: " Hola " } })).toEqual({ es: { welcome: "Hola" } });
    const result = textsPatchSchema.safeParse({ en: { aiNotice: "" } });
    expect(result.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["en.aiNotice", "required"]]);
  });
});
