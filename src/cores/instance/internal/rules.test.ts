import { describe, expect, it } from "vitest";

import { canonicalHost, sniffImageType } from "./rules";

describe("canonicalHost", () => {
  it.each(["n8n", "api.internal.example", "a-b.c9", "10.0.0.5", "::1", "fd00::1", "xn--bcher-kva.example"])("keeps %s", (host) => {
    expect(canonicalHost(host)).toBe(host);
  });

  it.each([
    ["fd00:0:0::1", "fd00::1"],
    ["::ffff:7f00:1", "::ffff:7f00:1"],
    ["fd00:0000:0000:0000:0000:0000:0000:0001", "fd00::1"],
  ])("stores IPv6 %s compressed as %s", (input, canonical) => {
    expect(canonicalHost(input)).toBe(canonical);
  });

  it.each([
    "",
    "http://n8n",
    "n8n:5678",
    "[::1]",
    "n8n/path",
    "-n8n",
    "n8n-",
    "n8n.",
    "a..b",
    "UPPER.example",
    `${"a".repeat(64)}.example`,
    "n8n 2",
    // Numeric forms that URL parsers read as 127.0.0.1 or 10.0.0.x.
    "2130706433",
    "0x7f000001",
    "127.1",
    "0177.0.0.1",
    "10.0.0.256",
    "intranet.123",
    "host.0x1f",
  ])("rejects %j", (host) => {
    expect(canonicalHost(host)).toBeNull();
  });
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