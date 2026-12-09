import { describe, expect, it } from "vitest";

import { domainsSchema, isSharedHostingSuffix, normalizeDomain, originMatches, SHARED_HOSTING_SUFFIXES } from "./domains";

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

describe("domainsSchema", () => {
  it("normalizes, drops duplicates and reports the invalid entry by position", () => {
    expect(domainsSchema.parse(["Example.com", "example.com", "shop.example.org"])).toEqual(["example.com", "shop.example.org"]);
    const result = domainsSchema.safeParse(["example.com", "https://bad"]);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["1", "invalid"]]);
  });

  it("takes between 1 and 20 entries", () => {
    expect(domainsSchema.safeParse([]).error?.issues[0]?.message).toBe("required");
    const twentyOne = Array.from({ length: 21 }, (_, i) => `d${i}.example.com`);
    expect(domainsSchema.safeParse(twentyOne).error?.issues[0]?.message).toBe("too_many");
    expect(domainsSchema.safeParse(twentyOne.slice(0, 20)).success).toBe(true);
  });
});

describe("isSharedHostingSuffix", () => {
  it.each([
    "github.io",
    "vercel.app",
    "netlify.app",
    "pages.dev",
    "web.app",
    "firebaseapp.com",
    "herokuapp.com",
    "up.railway.app",
    "onrender.com",
    "fly.dev",
    "azurewebsites.net",
  ])("flags %s", (domain) => {
    expect(isSharedHostingSuffix(domain)).toBe(true);
  });

  it("holds no other entry, each in the form a saved domain has", () => {
    expect(SHARED_HOSTING_SUFFIXES).toHaveLength(11);
    for (const suffix of SHARED_HOSTING_SUFFIXES) expect(normalizeDomain(suffix)).toBe(suffix);
  });

  it.each(["me.github.io", "github.io.evil.com", "notgithub.io", "railway.app", "github.com", "localhost"])("leaves %s alone", (domain) => {
    expect(isSharedHostingSuffix(domain)).toBe(false);
  });

  it("judges what normalization stores: uppercase becomes the suffix, a trailing dot never gets saved", () => {
    expect(isSharedHostingSuffix(normalizeDomain(" GitHub.IO ") ?? "")).toBe(true);
    expect(normalizeDomain("github.io.")).toBeNull();
  });
});

describe("originMatches", () => {
  const production = { development: false };
  const development = { development: true };
  // [domains, origin, expected in production, expected in development]
  const cases: [string[], unknown, boolean, boolean][] = [
    // The entry itself and its subdomains.
    [["example.com"], "https://example.com", true, true],
    [["example.com"], "https://shop.example.com", true, true],
    [["example.com"], "https://a.b.example.com", true, true],
    [["shop.example.com"], "https://shop.example.com", true, true],
    [["shop.example.com"], "https://example.com", false, false],
    [["shop.example.com"], "https://other.example.com", false, false],
    // Look-alikes.
    [["example.com"], "https://badexample.com", false, false],
    [["example.com"], "https://example.com.evil.net", false, false],
    [["example.com"], "https://evil.net", false, false],
    [["example.com"], "https://example.com@evil.net", false, false],
    [["example.com"], "https://xexample.com", false, false],
    // Several entries.
    [["a.example", "b.example"], "https://www.b.example", true, true],
    // The port is ignored.
    [["example.com"], "https://example.com:8443", true, true],
    // Not an origin: missing, null, garbage, or more than an origin.
    [["example.com"], undefined, false, false],
    [["example.com"], null, false, false],
    [["example.com"], "", false, false],
    [["example.com"], "null", false, false],
    [["example.com"], "example.com", false, false],
    [["example.com"], "garbage", false, false],
    [["example.com"], 42, false, false],
    [["example.com"], "https://example.com/", false, false],
    [["example.com"], "https://example.com/path", false, false],
    [["example.com"], "https://user:pw@example.com", false, false],
    [["example.com"], "https://example.com?x", false, false],
    [["example.com"], "HTTPS://EXAMPLE.COM", false, false],
    [["example.com"], `https://${"a".repeat(3000)}.example.com`, false, false],
    // Other schemes.
    [["example.com"], "http://example.com", false, false],
    [["example.com"], "ftp://example.com", false, false],
    [["example.com"], "file:///etc/passwd", false, false],
    [["example.com"], "javascript://example.com", false, false],
    [["example.com"], "chrome-extension://example.com", false, false],
    // Loopback: http only in development and only for the entry localhost.
    [["localhost"], "http://localhost:3000", false, true],
    [["localhost"], "http://127.0.0.1:3000", false, true],
    [["localhost"], "http://[::1]:3000", false, true],
    [["localhost"], "https://localhost", true, true],
    [["localhost"], "http://sub.localhost", false, false],
    [["localhost"], "http://evil.localhost.example", false, false],
    [["example.com"], "http://localhost:3000", false, false],
    [["example.com", "localhost"], "http://localhost:3000", false, true],
    [["example.com"], "http://example.com", false, false],
    // An IP is never an entry's subdomain.
    [["example.com"], "https://127.0.0.1", false, false],
    [["localhost"], "https://127.0.0.1", false, false],
  ];

  it.each(cases)("%j × %j", (domains, origin, inProduction, inDevelopment) => {
    expect(originMatches(domains, origin, production)).toBe(inProduction);
    expect(originMatches(domains, origin, development)).toBe(inDevelopment);
  });
});
