import { describe, expect, it } from "vitest";

import { parseInput, type InvalidInputError } from "@/platform/domain";

import { agentPatchSchema, checkFallbacks, createBotSchema } from "./rules";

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
