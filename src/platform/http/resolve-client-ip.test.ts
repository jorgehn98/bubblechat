import { describe, expect, it } from "vitest";

import { resolveClientIp, type ClientIpConfig } from "./resolve-client-ip";

const forwarded = (value: string, config: Partial<ClientIpConfig> = {}) =>
  resolveClientIp(new Headers({ "x-forwarded-for": value }), { trustedProxies: [], ...config });

describe("resolveClientIp from x-forwarded-for", () => {
  it.each([
    ["the only entry, the TCP peer the preload wrote", "203.0.113.7", [], "203.0.113.7"],
    ["the rightmost entry when no proxy is trusted, whatever the client wrote on the left", "10.9.9.9, 198.51.100.1, 203.0.113.7", [], "203.0.113.7"],
    ["the last untrusted entry, skipping a trusted proxy on the right", "203.0.113.7, 192.0.2.10", ["192.0.2.0/24"], "203.0.113.7"],
    ["the first untrusted entry from the right, not the spoofed one on its left", "1.1.1.1, 203.0.113.7, 192.0.2.10", ["192.0.2.0/24"], "203.0.113.7"],
    ["a chain of trusted hops", "203.0.113.7, 192.0.2.10, 192.0.2.11", ["192.0.2.0/24"], "203.0.113.7"],
    ["a single trusted address, not a range", "203.0.113.7, 192.0.2.10", ["192.0.2.10"], "203.0.113.7"],
    ["a proxy outside the trusted range as the client", "203.0.113.7, 192.0.3.10", ["192.0.2.0/24"], "192.0.3.10"],
    ["IPv6 clients", "2001:db8:1::5, 2001:db8:f::1", ["2001:db8:f::/48"], "2001:db8:1::5"],
    ["a trusted IPv4 proxy seen as an IPv4-mapped address", "203.0.113.7, ::ffff:192.0.2.10", ["192.0.2.0/24"], "203.0.113.7"],
    ["spaces around entries", "  203.0.113.7 ,  192.0.2.10  ", ["192.0.2.0/24"], "203.0.113.7"],
    ["null when every entry is trusted", "192.0.2.5, 192.0.2.10", ["192.0.2.0/24"], null],
    ["null when an invalid entry comes before an untrusted IP", "203.0.113.7, not-an-ip", [], null],
    ["null when an invalid entry sits between trusted proxies and the client", "203.0.113.7, garbage, 192.0.2.10", ["192.0.2.0/24"], null],
    ["null for a trailing comma", "203.0.113.7,", [], null],
    ["null for an empty header", "", [], null],
    ["null for a name, a port or a path", "203.0.113.7:8080", [], null],
    ["null for a CIDR written as a client", "203.0.113.0/24", [], null],
  ])("returns %s", (_, header, trustedProxies, expected) => {
    expect(forwarded(header, { trustedProxies })).toBe(expected);
  });

  it("returns null without the header", () => {
    expect(resolveClientIp(new Headers(), { trustedProxies: [] })).toBeNull();
  });
});

describe("resolveClientIp with a client IP header", () => {
  const config = { header: "cf-connecting-ip", trustedProxies: [] };

  it("takes that header, trimmed, and ignores x-forwarded-for", () => {
    const headers = new Headers({ "cf-connecting-ip": " 203.0.113.7 ", "x-forwarded-for": "1.1.1.1" });
    expect(resolveClientIp(headers, config)).toBe("203.0.113.7");
    expect(resolveClientIp(new Headers({ "cf-connecting-ip": "2001:db8::1" }), config)).toBe("2001:db8::1");
  });

  it.each([["garbage"], [""], ["203.0.113.7, 1.1.1.1"]])("returns null for %j, without falling back to x-forwarded-for", (value) => {
    expect(resolveClientIp(new Headers({ "cf-connecting-ip": value, "x-forwarded-for": "1.1.1.1" }), config)).toBeNull();
  });

  it("returns null when the header is missing", () => {
    expect(resolveClientIp(new Headers({ "x-forwarded-for": "1.1.1.1" }), config)).toBeNull();
  });
});
