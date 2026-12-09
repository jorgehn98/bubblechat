// The gallery keeps its own copy of the knowledge texts (the dictionary is the product's);
// this fails when the two drift apart.
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { copy as documentCopy } from "../document/_copy";
import { copy } from "./_copy";

describe.each(["es", "en"] as const)("knowledge texts (%s)", (lang) => {
  const k = dictionary(lang).knowledge;

  it("are the same in the gallery and in the dictionary: list", () => {
    expect(copy[lang].texts).toEqual(k.texts);
  });

  it("are the same in the gallery and in the dictionary: detail", () => {
    expect(documentCopy[lang].texts).toEqual({ ...k.detail.texts, document: k.texts.document });
  });
});
