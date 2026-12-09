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

  it("allows URLs under generic keys only at their own paths", () => {
    const allowed = {
      brand: { name: "Client", avatarUrl: "https://chat.example.net/appearance-images/x/avatar?v=1" },
      texts: {
        legalUrl: "https://client.example/legal",
        buttons: [{ label: "Docs", kind: "link", value: "https://client.example/docs" }],
      },
      poweredBy: { show: true, label: "Studio", url: "https://studio.example/" },
    };
    expect(scanPublicConfig("fixture", allowed)).toEqual([]);

    const misplaced = {
      brand: { name: "Client", url: "https://client.example" },
      note: { value: "https://client.example/x" },
      texts: { buttons: [{ label: "https://client.example/label", kind: "message", value: "hi" }] },
      poweredBy: { show: true, value: "https://studio.example/" },
    };
    expect(scanPublicConfig("fixture", misplaced).map((v) => v.key).toSorted()).toEqual(
      [
        "fixture:brand.url [URL key outside the public allowlist]",
        "fixture:brand.url [URL outside the public allowlist]",
        "fixture:note.value [URL outside the public allowlist]",
        "fixture:texts.buttons[0].label [URL outside the public allowlist]",
        "fixture:poweredBy.value [URL outside the public allowlist]",
      ].toSorted(),
    );
  });

  it("registers the appearances producer, whose populated config carries every public URL it may", () => {
    const producer = publicConfigProducers.find((p) => p.name === "appearances.publicConfig");
    const config = JSON.stringify(producer?.produce());
    for (const url of ["avatarUrl", "logoUrl", "legalUrl", "privacyUrl", "https://studio.example/", "https://client.example/docs"]) {
      expect(config).toContain(url);
    }
  });
});
