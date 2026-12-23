import { describe, expect, it } from "vitest";

import { cleanText, compactData, compactRef, contentHash, contentWords, foldText, normalizeRef, queryTerms, searchTextOf, valueOf } from "./normalize";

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

const plain = (...words: string[]) => words.map((word) => ({ joined: word, split: word }));

describe("queryTerms", () => {
  it("gives a quantity both spellings, whether the query glued it or split it", () => {
    expect(queryTerms("cargador 15w 12v negro")).toEqual([
      { joined: "cargador", split: "cargador" },
      { joined: "15w", split: "15 w" },
      { joined: "12v", split: "12 v" },
      { joined: "negro", split: "negro" },
    ]);
    expect(queryTerms("15 w 1,5 mm")).toEqual([
      { joined: "15w", split: "15 w" },
      { joined: "1,5mm", split: "1,5 mm" },
    ]);
  });

  it("keeps a number and a word that is not a unit as two words", () => {
    expect(queryTerms("42 azul")).toEqual(plain("42", "azul"));
    expect(queryTerms("talla 42 rojo")).toEqual(plain("talla", "42", "rojo"));
    expect(queryTerms("12 vdc")).toEqual([{ joined: "12vdc", split: "12 vdc" }]);
    expect(queryTerms("2 led 20 kg")).toEqual([...plain("2", "led"), { joined: "20kg", split: "20 kg" }]);
  });

  it("leaves references, bare numbers and long words alone", () => {
    expect(queryTerms("p6000n 20 modelo 12 mesas")).toEqual([
      { joined: "p6000n", split: "p6000n" },
      { joined: "20", split: "20" },
      { joined: "modelo", split: "modelo" },
      { joined: "12", split: "12" },
      { joined: "mesas", split: "mesas" },
    ]);
  });
});

describe("contentWords", () => {
  it("drops stop words of both languages and punctuation at the edges of a word", () => {
    expect(contentWords("necesito una lampara de pie, negra (ip44) para el salon")).toBe("lampara pie negra ip44 salon");
    expect(contentWords("a lamp for the kitchen")).toBe("lamp kitchen");
  });

  it("keeps «sin» and «no», which name products here", () => {
    expect(contentWords("busco un frigorifico no frost y pan sin gluten")).toBe("frigorifico no frost pan sin gluten");
  });

  it("keeps punctuation inside a word, quantities and short words that are not stop words", () => {
    expect(contentWords("ref ab-12/x de 15 w talla xl")).toBe("ref ab-12/x 15 w talla xl");
  });

  it("keeps every word when all of them are stop words, and gives nothing for punctuation alone", () => {
    expect(contentWords("de la")).toBe("de la");
    expect(contentWords("!! ?")).toBe("");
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
