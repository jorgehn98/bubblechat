import { describe, expect, it } from "vitest";
import { pickLanguage } from "./language";

describe("pickLanguage", () => {
  it("prefers an exact match regardless of case", () => {
    expect(pickLanguage("pt-br", ["pt-PT", "pt-BR", "en"])).toBe("pt-BR");
  });

  it("falls back to the primary subtag", () => {
    expect(pickLanguage("es-MX", ["en", "es"])).toBe("es");
    expect(pickLanguage("es", ["en", "es-ES"])).toBe("es-ES");
    expect(pickLanguage("es_AR", ["en", "es"])).toBe("es");
  });

  it("uses the first supported language when nothing fits", () => {
    expect(pickLanguage("fr-FR", ["es", "en"])).toBe("es");
    expect(pickLanguage("", ["en", "es"])).toBe("en");
  });

  it("returns undefined when the appearance declares no language", () => {
    expect(pickLanguage("es", [])).toBeUndefined();
  });
});
