import { describe, expect, it } from "vitest";

import { InvalidInputError } from "@/platform/domain";

import { AGENT_CONFIG_FIELDS, AGENT_SNAPSHOT_VERSION, checkAgentSnapshot, parseAgentSnapshot } from "./rules";

const settings = {
  systemPrompt: "You help visitors of {{brand_name}}.",
  model: "openai/gpt-5.5",
  fallbackModels: ["x-ai/grok-4.7"],
  zdr: false,
  reasoningEffort: "low",
  maxOutputTokens: 1500,
  turnTimeoutSeconds: 30,
  toolTimeoutSeconds: 10,
  maxSteps: 5,
  maxToolCalls: 8,
  historyMessages: 20,
  mcpConcurrentCalls: 2,
  provider: "openai",
  providerOnly: true,
  imageHosts: ["img.example.com"],
} as const;

describe("bots: agent configuration snapshots", () => {
  it("lists the 15 AgentSettings fields in the fixed order versions use", () => {
    expect([...AGENT_CONFIG_FIELDS]).toEqual([
      "systemPrompt",
      "model",
      "fallbackModels",
      "zdr",
      "reasoningEffort",
      "maxOutputTokens",
      "turnTimeoutSeconds",
      "toolTimeoutSeconds",
      "maxSteps",
      "maxToolCalls",
      "historyMessages",
      "mcpConcurrentCalls",
      "provider",
      "providerOnly",
      "imageHosts",
    ]);
  });

  it("accepts a complete canonical snapshot of the current schema version and preserves its values", () => {
    const parsed = parseAgentSnapshot(AGENT_SNAPSHOT_VERSION, settings);
    expect(parsed).toEqual(settings);
    expect(Object.keys(parsed)).toEqual([...AGENT_CONFIG_FIELDS]);
    const reversed = Object.fromEntries(Object.entries(settings).toReversed());
    expect(parseAgentSnapshot(AGENT_SNAPSHOT_VERSION, reversed)).toEqual(settings);
    expect(parseAgentSnapshot(AGENT_SNAPSHOT_VERSION, { ...settings, fallbackModels: [], maxSteps: null, provider: null, providerOnly: false, imageHosts: [] })).toMatchObject({
      fallbackModels: [],
      maxSteps: null,
      provider: null,
      providerOnly: false,
      imageHosts: [],
    });
  });

  it("rejects missing or extra keys and wrong types instead of rounding a partial snapshot", () => {
    const { maxSteps: _missing, ...withoutField } = settings;
    expect(() => parseAgentSnapshot(1, withoutField)).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, extra: true })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, zdr: "no" })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, systemPrompt: "" })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, systemPrompt: "   " })).toThrow(InvalidInputError);
    // Old prompts may keep leading or trailing spaces: they are valid as long as they are not empty after trim, and
    // the snapshot is served and restored unchanged.
    expect(parseAgentSnapshot(1, { ...settings, systemPrompt: " padded prompt " })).toMatchObject({ systemPrompt: " padded prompt " });
    expect(() => parseAgentSnapshot(1, { ...settings, systemPrompt: "x".repeat(200_001) })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, maxOutputTokens: 99 })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, maxSteps: 101 })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, reasoningEffort: "turbo" })).toThrow(InvalidInputError);
  });

  it("rejects invalid canonical values without trimming, lowercasing or deduplicating them", () => {
    expect(() => parseAgentSnapshot(1, { ...settings, provider: "OpenAI" })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, imageHosts: ["Example.com"] })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, imageHosts: ["img.example.com", "img.example.com"] })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, model: "not a model" })).toThrow(InvalidInputError);
  });

  it("rejects cross-field violations and unknown schema versions", () => {
    expect(() => checkAgentSnapshot({ ...settings, fallbackModels: [settings.model] })).toThrow(InvalidInputError);
    expect(() => checkAgentSnapshot({ ...settings, fallbackModels: [settings.fallbackModels[0], settings.fallbackModels[0]] })).toThrow(InvalidInputError);
    expect(() => checkAgentSnapshot({ ...settings, provider: null, providerOnly: true })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(1, { ...settings, provider: null, providerOnly: true })).toThrow(InvalidInputError);
    expect(() => parseAgentSnapshot(99, settings)).toThrow(InvalidInputError);
  });
});
