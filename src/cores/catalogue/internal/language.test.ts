import { describe, expect, it } from "vitest";

import { guessLanguage } from "./language";

describe("guessing the language of a catalogue", () => {
  it("reads Spanish product rows", () => {
    expect(guessLanguage(["Downlight empotrable negro 15W 3000K con driver"])).toBe("es");
    expect(guessLanguage(["Nombre", "Tornillo hexagonal para madera", "Tuerca de acero sin rosca", "Tamaño"])).toBe("es");
  });

  it("reads English product rows", () => {
    expect(guessLanguage(["Recessed downlight black 15W 3000K with driver"])).toBe("en");
    expect(guessLanguage(["Name", "Hex bolt for the frame", "Steel nut and washer"])).toBe("en");
  });

  it("counts an ñ, ¿ or ¡ as Spanish on its own, and an accented vowel once a Spanish word was found", () => {
    expect(guessLanguage(["Diseño", "Cañería"])).toBe("es");
    expect(guessLanguage(["¿Lo quieres?", "¡Oferta!"])).toBe("es");
    expect(guessLanguage(["Descripción", "Lámpara colgante para el salón", "Diseño"])).toBe("es");
  });

  it("does not take French, Portuguese or Catalan accents for Spanish", () => {
    expect(guessLanguage(["Écrou hexagonal inoxydable", "Vis à tête cylindrique", "Rondelle électrolytique"])).toBeNull();
    expect(guessLanguage(["Parafuso sextavado", "Porca em aço inoxidável", "Anilha ação"])).toBeNull();
    expect(guessLanguage(["Cargol hexagonal", "Femella d'acer inoxidable", "Volandera plàstica"])).toBeNull();
  });

  it("is unclear, so null, with too few words or with no letters at all", () => {
    expect(guessLanguage([])).toBeNull();
    expect(guessLanguage(["ABC-1001", "15W", "3000K", "0.35"])).toBeNull();
    expect(guessLanguage(["Tornillo M8", "Tuerca M8"])).toBeNull();
    expect(guessLanguage(["black"])).toBeNull();
  });

  it("is null for a catalogue that mixes both languages without one clearly ahead", () => {
    expect(guessLanguage(["Tornillo con arandela", "Steel bolt with the washer", "Tuerca para madera de acero", "Wood screw for the frame"])).toBeNull();
  });

  it("reads the language that dominates a mixed catalogue", () => {
    expect(guessLanguage(["Foco negro con driver", "Foco blanco para exterior", "Panel de aluminio", "Black spot with driver"])).toBe("es");
  });
});
