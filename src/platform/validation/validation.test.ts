import { describe, expect, it } from "vitest";

import type { InvalidInputError } from "@/platform/domain";

import { isPublicHttpsUrl, MAX_IMAGE_BYTES, normalizeDomain, parseHexColor, sniffImageType, validateImage } from ".";

describe("parseHexColor", () => {
  it.each([
    ["#5B5BD6", "#5b5bd6"],
    ["#aabbcc", "#aabbcc"],
  ])("accepts %s as %s", (input, expected) => {
    expect(parseHexColor(input)).toBe(expected);
  });

  it.each(["#abc", "abcdef", "#abcdeg", "#aabbccdd", " #aabbcc", "#aabbcc ", "red", "rgb(0,0,0)", "var(--x)", "#aabbcc;x", "url(#a)", "", 5, null])(
    "rejects %j",
    (input) => {
      expect(parseHexColor(input)).toBeNull();
    },
  );
});

describe("isPublicHttpsUrl", () => {
  it.each(["https://example.com", "https://example.com/a?b=1#c", "https://sub.example.com:8443/x"])("accepts %s", (url) => {
    expect(isPublicHttpsUrl(url)).toBe(true);
  });

  it.each(["http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "/path", "https://user:pw@example.com", "https://user@example.com", "https://", "example.com", ""])(
    "rejects %j",
    (url) => {
      expect(isPublicHttpsUrl(url)).toBe(false);
    },
  );
});

const bytes = (...values: number[]) => Uint8Array.from(values);

describe("sniffImageType", () => {
  it("recognises PNG, JPEG and WebP by their signatures", () => {
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe("image/webp");
  });

  it("rejects anything else, including SVG and RIFF files that are not WebP", () => {
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBeNull();
    expect(sniffImageType(bytes(0x89, 0x50))).toBeNull();
  });
});

const rejection = (image: { bytes: Uint8Array; type: string }) => {
  try {
    validateImage(image, "avatar");
  } catch (error) {
    return (error as InvalidInputError).fields;
  }
};

describe("validateImage", () => {
  const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);

  it("returns a valid image and reports the field of a rejected one", () => {
    expect(validateImage({ bytes: png, type: "image/png" }, "avatar")).toEqual({ bytes: png, type: "image/png" });
    const code = rejection;
    expect(code({ bytes: new Uint8Array(), type: "image/png" })).toEqual({ avatar: "required" });
    expect(code({ bytes: png, type: "image/svg+xml" })).toEqual({ avatar: "unsupported_type" });
    expect(code({ bytes: new Uint8Array(MAX_IMAGE_BYTES + 1).fill(1), type: "image/png" })).toEqual({ avatar: "too_large" });
    expect(code({ bytes: png, type: "image/jpeg" })).toEqual({ avatar: "type_mismatch" });
  });
});

describe("normalizeDomain", () => {
  it.each([
    ["example.com", "example.com"],
    ["  Shop.Example.COM ", "shop.example.com"],
    ["localhost", "localhost"],
    ["bücher.example", "xn--bcher-kva.example"],
    ["a-b.c9.example.co.uk", "a-b.c9.example.co.uk"],
  ])("accepts %j as %s", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "com",
    "intranet",
    "https://example.com",
    "example.com:8443",
    "example.com/path",
    "example.com?x=1",
    "example.com#x",
    "user@example.com",
    "*.example.com",
    "exa mple.com",
    "example.com.",
    ".example.com",
    "a..example.com",
    "-a.example.com",
    "a-.example.com",
    "exa_mple.com",
    "exa%6dple.com",
    "example.com\\evil.net",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0x7f000001",
    "[::1]",
    "::1",
    "10.0.0.256",
    "host.123",
    `${"a".repeat(64)}.example.com`,
    `${"a.".repeat(130)}com`,
    "localhost.",
  ])("rejects %j", (input) => {
    expect(normalizeDomain(input)).toBeNull();
  });

  it("rejects anything that is not a string", () => {
    for (const input of [undefined, null, 5, {}, ["example.com"]]) expect(normalizeDomain(input)).toBeNull();
  });
});
