import { describe, expect, it } from "vitest";
import { languageCandidates, requestedLanguages } from "./language";

describe("languageCandidates", () => {
  it("keeps the order, trims and drops empty tags and repeats in any case", () => {
    expect(languageCandidates([" de-DE ", "", undefined, null, "fr", "DE-de", "fr", "en"])).toEqual(["de-DE", "fr", "en"]);
  });

  it("offers at most eight", () => {
    const tags = ["es", "en", "fr", "pt", "de", "it", "nl", "pl", "ja", "zh"];
    expect(languageCandidates(tags)).toEqual(["es", "en", "fr", "pt", "de", "it", "nl", "pl"]);
  });
});

const page = (lang: string) => ({ documentElement: { lang } }) as Document;
const browser = (language: string, languages?: string[]) => ({ language, languages }) as unknown as Navigator;

describe("requestedLanguages", () => {
  it("puts the page language before the browser's preferences", () => {
    expect(requestedLanguages(page("ja"), browser("fr-FR", ["fr-FR", "en"]))).toEqual(["ja", "fr-FR", "en"]);
  });

  it("uses the browser's single language when it gives no list, and skips a page without one", () => {
    expect(requestedLanguages(page(""), browser("pt-BR", []))).toEqual(["pt-BR"]);
    expect(requestedLanguages(page(""), browser("it"))).toEqual(["it"]);
  });
});
