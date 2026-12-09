import { describe, expect, it } from "vitest";

import { cleanText, compactData, compactRef, contentHash, foldText, normalizeRef, queryTerms, searchTextOf, valueOf } from "./normalize";

describe("normalizeRef", () => {
  it("trims, lowercases, collapses spaces and keeps accents and punctuation", () => {
    expect(normalizeRef("  AB-12   Rojo\t\n")).toBe("ab-12 rojo");
    expect(normalizeRef("Café")).toBe("café");
  });

  it("applies NFKC, so full-width and ligature forms meet their plain ones", () => {
    expect(normalizeRef("ＡＢ１２")).toBe("ab12");
    expect(normalizeRef("ﬁn")).toBe("fin");
    // Composed and decomposed é are the same reference.
    expect(normalizeRef("e\u0301")).toBe(normalizeRef("\u00e9"));
  });
});

describe("compactRef", () => {
  it("keeps only letters and digits, lowercase and without accents", () => {
    expect(compactRef("AB-12 / Ñandú.3")).toBe("ab12nandu3");
    expect(compactRef("---")).toBe("");
  });
});

describe("foldText", () => {
  it("lowercases, removes accents and collapses spaces", () => {
    expect(foldText("  Camión   ROJO  ")).toBe("camion rojo");
  });
});

describe("queryTerms", () => {
  it("gives a quantity both spellings, whether the query glued it or split it", () => {
    expect(queryTerms("downlight 15w 3000k negro")).toEqual([
      { joined: "downlight", split: "downlight" },
      { joined: "15w", split: "15 w" },
      { joined: "3000k", split: "3000 k" },
      { joined: "negro", split: "negro" },
    ]);
    expect(queryTerms("15 w 1,5 mm")).toEqual([
      { joined: "15w", split: "15 w" },
      { joined: "1,5mm", split: "1,5 mm" },
    ]);
  });

  it("leaves references, bare numbers and long words alone", () => {
    expect(queryTerms("p6000n 20 modelo 12 lamparas")).toEqual([
      { joined: "p6000n", split: "p6000n" },
      { joined: "20", split: "20" },
      { joined: "modelo", split: "modelo" },
      { joined: "12", split: "12" },
      { joined: "lamparas", split: "lamparas" },
    ]);
  });
});

describe("searchTextOf", () => {
  it("joins the folded values of the searchable columns only, in their order", () => {
    const data = { sku: "AB-1", name: "Camión rojo", note: "secret", empty: "" };
    expect(searchTextOf(data, ["sku", "name", "empty", "absent"])).toBe("ab-1 camion rojo");
  });

  it("does not read inherited properties as values", () => {
    expect(searchTextOf({}, ["constructor", "toString"])).toBe("");
    expect(valueOf({}, "constructor")).toBe("");
  });
});

describe("contentHash and compactData", () => {
  it("does not depend on key order or on empty values", () => {
    expect(contentHash({ a: "1", b: "2", c: "" })).toBe(contentHash({ b: "2", a: "1" }));
    expect(contentHash({ a: "1" })).not.toBe(contentHash({ a: "2" }));
    expect(contentHash({ a: "1", b: "" })).toBe(contentHash(compactData({ a: "1", b: "" })));
  });

  it("tells apart values that would join into the same text", () => {
    expect(contentHash({ a: "1", b: "2" })).not.toBe(contentHash({ a: "12" }));
  });
});

describe("cleanText", () => {
  it("drops NUL characters and lone surrogates, which Postgres would refuse", () => {
    expect(cleanText("a\0b\ud800c")).toBe("ab\ufffdc");
  });
});
