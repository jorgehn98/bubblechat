import { describe, expect, it } from "vitest";

import { decodeText, hasUsefulText, nameKeyOf, normalizeSearchText, normalizeText } from "./text";

describe("decodeText", () => {
  it("reads UTF-8 and drops the byte order mark", () => {
    expect(decodeText(Buffer.from("\uFEFFcafé ñ", "utf8"))).toBe("café ñ");
  });

  it("falls back to Windows-1252 when the bytes are not valid UTF-8", () => {
    // 0xE9 is é and 0x80 is € in Windows-1252, and neither starts a valid UTF-8 sequence here.
    expect(decodeText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x35]))).toBe("café €5");
  });
});

describe("normalizeText", () => {
  it("applies NFC, LF line ends, drops control characters and collapses runs of blank lines", () => {
    expect(normalizeText("cafe\u0301\r\nline\u0000 two\u200B\u0085\r\r\r\n\n\n\nend\tx")).toBe("café\nline two\n\nend\tx");
  });

  it.each(["\v", "\f", "\u0085"])("reads the line and page separator %j as a line end, never joining the words around it", (separator) => {
    expect(normalizeText(`Lunes a viernes${separator}Sábados`)).toBe("Lunes a viernes\nSábados");
  });

  it("keeps one blank line between paragraphs and trims the ends", () => {
    expect(normalizeText("\n\n  a\n\nb  \n")).toBe("a\n\nb");
  });
});

describe("normalizeText on hostile runs of spaces", () => {
  // The text of a document reaches this in the main process: a regex that backtracks over a long run of
  // spaces would block the event loop of the whole app. Each case must finish in about a millisecond; a second is the bar.
  it.each([200_000, 2_000_000])("takes linear time with %i spaces between two letters, and with a long run before a line end", (spaces) => {
    const started = performance.now();
    expect(normalizeText(`a${" ".repeat(spaces)}b`)).toBe(`a${" ".repeat(spaces)}b`);
    expect(normalizeText(`a${" ".repeat(spaces)}\nb\t\t\nc`)).toBe("a\nb\nc");
    expect(normalizeSearchText(`a${" ".repeat(spaces)}b`)).toBe("a b");
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("drops the spaces and tabs at the end of each line, and only there", () => {
    expect(normalizeText("a \t \n b \n\t\nc\t")).toBe("a\n b\n\nc");
  });
});

describe("normalizeSearchText", () => {
  it("lowercases, strips diacritics and collapses spaces, the same for text and queries", () => {
    expect(normalizeSearchText("  Garantía  DEL   Envío\n¿Cuánto?")).toBe("garantia del envio ¿cuanto?");
    expect(normalizeSearchText("ﬁnal Ångström")).toBe("final angstrom");
  });

  it("drops soft hyphens, which nobody sees or types", () => {
    expect(normalizeSearchText("garan\u00ADtía")).toBe("garantia");
  });
});

describe("nameKeyOf", () => {
  it("compares names by NFC, trim and case", () => {
    expect(nameKeyOf("  Guía.PDF ")).toBe(nameKeyOf("guía.pdf".normalize("NFD")));
    expect(nameKeyOf("A.pdf")).not.toBe(nameKeyOf("B.pdf"));
  });
});

describe("hasUsefulText", () => {
  it("counts characters that are not whitespace against the 100 character floor", () => {
    expect(hasUsefulText(`${"ab ".repeat(49)}`)).toBe(false); // 98 characters
    expect(hasUsefulText(`${"ab ".repeat(50)}\n`)).toBe(true); // 100
  });
});
