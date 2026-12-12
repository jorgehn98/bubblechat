import { describe, expect, it } from "vitest";

import { parseInput, type InvalidInputError } from "@/platform/domain";

import { agentPatchSchema, botLanguagesSchema, checkFallbacks, createBotSchema, defaultFirst } from "./rules";

const fieldsOf = (run: () => void) => {
  try {
    run();
  } catch (error) {
    return (error as InvalidInputError).fields;
  }
};

describe("checkFallbacks", () => {
  it("accepts distinct fallbacks other than the model, or none", () => {
    expect(fieldsOf(() => checkFallbacks("openai/gpt-5.5", []))).toBeUndefined();
    expect(fieldsOf(() => checkFallbacks("openai/gpt-5.5", ["x-ai/grok-4.7", "qwen/qwen4-35b-a3b"]))).toBeUndefined();
  });

  it("rejects a repeated fallback and a fallback equal to the model", () => {
    expect(fieldsOf(() => checkFallbacks("openai/gpt-5.5", ["x-ai/grok-4.7", "x-ai/grok-4.7"]))).toEqual({ fallbackModels: "duplicate" });
    expect(fieldsOf(() => checkFallbacks("openai/gpt-5.5", ["openai/gpt-5.5"]))).toEqual({ fallbackModels: "same_as_model" });
  });
});

describe("bot input", () => {
  const valid = { clientId: "c", name: " Bot ", systemPrompt: " Hi ", model: "openai/gpt-5.5" };
  const code = (model: string) => parseInput(createBotSchema, { ...valid, model });

  it("trims, defaults the fallbacks to none and zdr to false", () => {
    expect(createBotSchema.parse(valid)).toEqual({ clientId: "c", name: "Bot", systemPrompt: "Hi", model: "openai/gpt-5.5", fallbackModels: [], zdr: false });
  });

  it.each([
    ["a name over 120", { name: "x".repeat(121) }],
    ["a prompt over 200000", { systemPrompt: "x".repeat(200_001) }],
    ["a model that is not an id", { model: "gpt 5" }],
    ["a fallback that is not an id", { fallbackModels: ["gpt-5"] }],
    ["four fallbacks", { fallbackModels: ["a/b", "c/d", "e/f", "g/h"] }],
    ["an unknown field", { color: "red" }],
  ])("rejects %s", (_, change) => {
    expect(createBotSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });

  it("reports an empty main model as required and a malformed one as invalid", () => {
    expect(fieldsOf(() => code("  "))).toEqual({ model: "required" });
    expect(fieldsOf(() => code("gpt 5"))).toEqual({ model: "invalid" });
  });

  it("a patch may be empty: absent keys keep their value", () => {
    expect(agentPatchSchema.parse({})).toEqual({});
  });
});

const parseLanguages = (input: unknown) => parseInput(botLanguagesSchema, input);
const errorsOf = (input: unknown) => fieldsOf(() => parseLanguages(input));

describe("bot languages (BOT-D14)", () => {
  it("keeps the languages in the catalogue's order, whatever order they come in", () => {
    expect(parseLanguages({ languages: ["it", "es", "fr"], defaultLanguage: "fr" })).toEqual({ languages: ["es", "fr", "it"], defaultLanguage: "fr" });
    expect(parseLanguages({ languages: ["en"], defaultLanguage: "en" })).toEqual({ languages: ["en"], defaultLanguage: "en" });
  });

  it.each([
    ["none", { languages: [], defaultLanguage: "es" }, { languages: "required" }],
    ["one outside the catalogue", { languages: ["es", "ja"], defaultLanguage: "es" }, { languages: "invalid" }],
    ["a region tag", { languages: ["es-ES"], defaultLanguage: "es" }, { languages: "invalid" }],
    ["a repeated one", { languages: ["es", "en", "es"], defaultLanguage: "es" }, { languages: "duplicate" }],
    ["a default outside the catalogue", { languages: ["es"], defaultLanguage: "ja" }, { defaultLanguage: "invalid" }],
    ["a default that is not active", { languages: ["es", "en"], defaultLanguage: "fr" }, { defaultLanguage: "not_active" }],
    ["more than the catalogue holds", { languages: ["es", "en", "fr", "pt", "de", "it", "es"], defaultLanguage: "es" }, { languages: "too_many" }],
    ["a default that is not a string", { languages: ["es"], defaultLanguage: 1 }, { defaultLanguage: "invalid" }],
    ["an unknown key", { languages: ["es"], defaultLanguage: "es", order: [] }, { input: "invalid" }],
  ])("rejects %s", (_, input, fields) => {
    expect(errorsOf(input)).toEqual(fields);
  });

  it("does not add a default error to an empty list, which already says what to fix", () => {
    expect(errorsOf({ languages: [], defaultLanguage: "fr" })).toEqual({ languages: "required" });
  });

  it("reads them with the default first and the rest in the catalogue's order", () => {
    expect(defaultFirst(["es", "en", "fr"], "fr")).toEqual(["fr", "es", "en"]);
    expect(defaultFirst(["en", "es"], "es")).toEqual(["es", "en"]);
    expect(defaultFirst(["it"], "it")).toEqual(["it"]);
  });
});
