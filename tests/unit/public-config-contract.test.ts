import { describe, expect, expectTypeOf, it } from "vitest";

import type { publicConfig } from "@/cores/appearances";
import { toPublicConfig } from "@/cores/appearances/internal/public-config";
import { initialTexts } from "@/cores/appearances/internal/texts";
import type { publicStatus } from "@/cores/publication";

import type { ErrorCode } from "@/app/api/widget/_lib/http";

import type { ApiErrorCode, PublicConfig, PublicStatus } from "../../widget/src/api/types";

/**
 * The widget's contract (docs/widget-api.md) against what appearances produces. The core cannot
 * import the widget's types, so this is where a drift in either side fails: the compile-time
 * assertion for the shape, the runtime one for the keys of a populated config.
 */
describe("appearances.publicConfig against the widget contract", () => {
  it("returns exactly the widget's PublicConfig without status, or null", () => {
    expectTypeOf<Awaited<ReturnType<typeof publicConfig>>>().toEqualTypeOf<Omit<PublicConfig, "status"> | null>();
  });

  it("returns exactly the widget's PublicStatus from publication", () => {
    expectTypeOf<Awaited<ReturnType<typeof publicStatus>>>().toEqualTypeOf<PublicStatus>();
    expectTypeOf<PublicStatus>().toEqualTypeOf<Awaited<ReturnType<typeof publicStatus>>>();
  });

  it("uses exactly the error codes of the widget's contract in the routes", () => {
    expectTypeOf<ErrorCode>().toEqualTypeOf<ApiErrorCode>();
  });

  it("produces the keys the contract names, no more", () => {
    const texts = initialTexts();
    texts.es.privacyUrl = "https://client.example/privacy";
    texts.es.legalUrl = "https://client.example/legal";
    const config: Omit<PublicConfig, "status"> = toPublicConfig(
      {
        id: "0b9f2d6e-6a3c-4a49-8f3b-1c2d3e4f5a6b",
        name: "Client",
        accent: "#5b5bd6",
        theme: "auto",
        position: "right",
        radius: "lg",
        conversationPersistence: false,
        languages: ["es", "en"],
        defaultLanguage: "es",
        texts,
        proactive: { enabled: true, trigger: "after_delay", delaySeconds: 5 },
        poweredBy: { mode: "inherit", name: null, url: null },
        imageVersions: { logo: 1, avatar: 1 },
        imageHosts: ["images.client.example"],
        feedbackEnabled: false,
      },
      { name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" },
      "es",
      "https://chat.example.net",
    );
    expect(Object.keys(config).toSorted()).toEqual([
      "appearanceId",
      "brand",
      "feedbackEnabled",
      "imageHosts",
      "language",
      "languages",
      "poweredBy",
      "proactive",
      "style",
      "texts",
      "theme",
    ]);
    expect(Object.keys(config.style).toSorted()).toEqual(["accent", "position", "radius"]);
    expect(Object.keys(config.brand).toSorted()).toEqual(["avatarUrl", "logoUrl", "name"]);
    expect(Object.keys(config.proactive).toSorted()).toEqual(["delaySeconds", "enabled", "trigger"]);
    expect(Object.keys(config.texts).toSorted()).toEqual([
      "aiNotice",
      "buttons",
      "inputPlaceholder",
      "launcherLabel",
      "legalUrl",
      "privacyFirstLayer",
      "privacyUrl",
      "proactiveMessage",
      "title",
      "welcome",
    ]);
    expect(config).not.toHaveProperty("status");
    expect(config).not.toHaveProperty("conversationPersistence");
  });

  it("adds conversationPersistence only when enabled, and the widget accepts the optional field", () => {
    const config: Omit<PublicConfig, "status"> = toPublicConfig(
      {
        id: "0b9f2d6e-6a3c-4a49-8f3b-1c2d3e4f5a6b",
        name: "Client",
        accent: "#5b5bd6",
        theme: "auto",
        position: "right",
        radius: "lg",
        conversationPersistence: true,
        languages: ["es"],
        defaultLanguage: "es",
        texts: initialTexts(),
        proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
        poweredBy: { mode: "inherit", name: null, url: null },
        imageVersions: { logo: null, avatar: null },
        imageHosts: [],
        feedbackEnabled: false,
      },
      { name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" },
      "es",
      "https://chat.example.net",
    );
    expect(config.conversationPersistence).toEqual({ days: 30 });
    expect(Object.keys(config).toSorted()).toEqual([
      "appearanceId",
      "brand",
      "conversationPersistence",
      "feedbackEnabled",
      "imageHosts",
      "language",
      "languages",
      "poweredBy",
      "proactive",
      "style",
      "texts",
      "theme",
    ]);
  });
});
