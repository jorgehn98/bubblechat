import { describe, expect, it } from "vitest";

import { assistantText, excerpt, InvalidMessageError, visitorText } from "./internal/text";

describe("visitorText", () => {
  it("trims the text", () => {
    expect(visitorText("  Hola, ¿abrís el domingo?\n")).toBe("Hola, ¿abrís el domingo?");
  });

  it("accepts 2000 UTF-16 code units after trimming", () => {
    expect(visitorText(` ${"x".repeat(2000)} `)).toHaveLength(2000);
    // Each emoji is two UTF-16 code units.
    expect(visitorText("😀".repeat(1000))).toHaveLength(2000);
  });

  it.each([
    ["an empty text", ""],
    ["only whitespace", " \n\t "],
    ["2001 code units", "x".repeat(2001)],
    ["1000 emoji and one letter (2001 code units)", `${"😀".repeat(1000)}a`],
    ["a value that is not a string", 42],
    ["a NUL character", "Hola\u0000mundo"],
    ["a lone high surrogate", "Hola \uD83D"],
    ["a lone low surrogate", "\uDE00 Hola"],
  ])("rejects %s", (_, text) => {
    expect(() => visitorText(text)).toThrow(InvalidMessageError);
  });

  it("names the rule, never the text", () => {
    const text = `Ana García ${"x".repeat(2000)}`;
    let message = "";
    try {
      visitorText(text);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/2000/);
    expect(message).not.toContain("Ana");
  });
});

describe("assistantText", () => {
  it("keeps a text within the ceiling and its completeness", () => {
    expect(assistantText("Hola", true)).toEqual({ text: "Hola", complete: true });
    expect(assistantText("Hol", false)).toEqual({ text: "Hol", complete: false });
    expect(assistantText("x".repeat(50_000), true)).toEqual({ text: "x".repeat(50_000), complete: true });
  });

  it("returns null for an empty text", () => {
    expect(assistantText("", true)).toBeNull();
    expect(assistantText("\u0000\u0000", false)).toBeNull();
  });

  it("removes NUL and replaces lone surrogates, keeping the completeness given", () => {
    expect(assistantText("Ho\u0000la", true)).toEqual({ text: "Hola", complete: true });
    expect(assistantText("Hola \uD83D", false)).toEqual({ text: "Hola \uFFFD", complete: false });
    expect(assistantText("Hola 😀", true)).toEqual({ text: "Hola 😀", complete: true });
  });

  it("measures the text after removing NUL", () => {
    expect(assistantText(`${"x".repeat(50_000)}\u0000`, true)).toEqual({ text: "x".repeat(50_000), complete: true });
  });

  it("truncates a text over 50000 code units and marks it incomplete", () => {
    expect(assistantText("x".repeat(50_001), true)).toEqual({ text: "x".repeat(50_000), complete: false });
  });

  it("never splits a surrogate pair when truncating", () => {
    // The emoji spans code units 49999 and 50000: it is dropped whole.
    const result = assistantText(`${"x".repeat(49_999)}😀tail`, true);
    expect(result).toEqual({ text: "x".repeat(49_999), complete: false });
  });
});
describe("excerpt", () => {
  it("keeps a short text and passes null through", () => {
    expect(excerpt("Hola")).toBe("Hola");
    expect(excerpt(null)).toBeNull();
    expect(excerpt("x".repeat(200))).toBe("x".repeat(200));
  });

  it("cuts to 200 UTF-16 code units", () => {
    expect(excerpt("x".repeat(201))).toBe("x".repeat(200));
  });

  it("never splits a surrogate pair", () => {
    // The emoji spans code units 199 and 200: it is dropped whole.
    expect(excerpt(`${"x".repeat(199)}😀tail`)).toBe("x".repeat(199));
    expect(excerpt(`${"x".repeat(198)}😀tail`)).toBe(`${"x".repeat(198)}😀`);
  });
});
