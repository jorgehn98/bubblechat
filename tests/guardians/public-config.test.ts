import { describe, expect, it } from "vitest";

import { publicConfigProducers, scanPublicConfig } from "./public-config";

describe("guardian 7: public widget config", () => {
  it("finds nothing secret in the registered producers", async () => {
    for (const producer of publicConfigProducers) {
      expect(scanPublicConfig(producer.name, await producer.produce())).toEqual([]);
    }
  });

  it("reports prompts, models, tool URLs, secrets, tokens and keys, by key and by value", () => {
    const leaky = {
      title: "Hi {{visitor_name}}",
      systemPrompt: "You are a helpful assistant",
      model: "x",
      fallback_models: ["y"],
      greeting: "anthropic/claude-sonnet-4",
      privacyUrl: "https://example.com/privacy",
      tools: [{ name: "lookup" }],
      webhookUrl: "https://hooks.example.com/lead",
      apiKey: "x",
      sessionToken: "x",
      footer: "Bearer abc.def",
      theme: { image: "https://cdn.example.com/a.png", note: "sk-or-v1-0123456789abcdef" },
    };
    expect(scanPublicConfig("fixture", leaky).map((v) => v.key).toSorted()).toEqual(
      [
        "fixture:title [template placeholder]",
        "fixture:systemPrompt [forbidden key]",
        "fixture:model [forbidden key]",
        "fixture:fallback_models [forbidden key]",
        "fixture:greeting [model id]",
        "fixture:tools [forbidden key]",
        "fixture:webhookUrl [URL key outside the public allowlist]",
        "fixture:webhookUrl [URL outside the public allowlist]",
        "fixture:apiKey [forbidden key]",
        "fixture:sessionToken [forbidden key]",
        "fixture:footer [bearer token]",
        "fixture:theme.image [URL outside the public allowlist]",
        "fixture:theme.note [API key]",
      ].toSorted(),
    );
  });

  it("accepts a public config with allowlisted URLs, style tokens and texts", () => {
    const clean = {
      name: "Support",
      logoUrl: "https://cdn.example.com/logo.svg",
      privacyUrl: "https://example.com/privacy",
      tokens: { accent: "#5b5bd6", radius: "12px" },
      texts: { es: { welcome: "Hola, ¿en qué te ayudo?" }, en: { welcome: "Hi, how can I help?" } },
      aiNotice: "You are talking to an AI assistant.",
      buttons: [{ label: "Pricing", message: "What are your prices?" }],
    };
    expect(scanPublicConfig("fixture", clean)).toEqual([]);
  });
});