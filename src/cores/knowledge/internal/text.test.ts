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

  it("keeps one blank line between paragraphs and trims the ends", () => {
    expect(normalizeText("\n\n  a\n\nb  \n")).toBe("a\n\nb");
  });
});

describe("normalizeSearchText", () => {
  it("lowercases, strips diacritics and collapses spaces, the same for text and queries", () => {
    expect(normalizeSearchText("  Garantía  DEL   Envío\n¿Cuánto?")).toBe("garantia del envio ¿cuanto?");
    expect(normalizeSearchText("ﬁnal Ångström")).toBe("final angstrom");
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
