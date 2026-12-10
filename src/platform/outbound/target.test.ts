import { describe, expect, it } from "vitest";

import { OutboundError } from "./errors";
import { validateTargetUrl } from "./target";

function codeOf(url: string, internalHosts: readonly string[] = []): unknown {
  try {
    validateTargetUrl(url, internalHosts);
    return undefined;
  } catch (error) {
    return error instanceof OutboundError ? error.code : error;
  }
}

describe("validateTargetUrl", () => {
  it.each<[string, string, string[]]>([
    ["an https URL", "https://hooks.example.com/path?x=1", []],
    ["an uppercase host", "https://HOOKS.Example.COM/x", []],
    ["a public IPv4 literal", "https://8.8.8.8/x", []],
    ["a public IPv6 literal", "https://[2606:4700::1111]/x", []],
    ["a name that resolves later (checked at call time)", "https://localhost/x", []],
    ["http to an internal single-label host", "http://n8n:5678/webhook", ["n8n"]],
    ["an internal host listed with spaces and uppercase", "http://n8n:5678/webhook", ["  N8N "]],
    ["an internal host written in uppercase in the URL", "http://N8N:5678/webhook", ["n8n"]],
    ["http to an internal Compose service with an underscore", "http://n8n_app:5678/x", ["n8n_app"]],
    ["an internal private IP", "http://10.0.0.5/x", ["10.0.0.5"]],
    ["an internal IP written as a decimal shorthand", "http://2130706433/x", ["127.0.0.1"]],
    ["an internal IPv6 listed with brackets", "http://[::1]:8080/x", ["[::1]"]],
    ["an internal IPv6 listed uncompressed", "http://[::1]:8080/x", ["0:0:0:0:0:0:0:1"]],
  ])("accepts %s", (_, url, internalHosts) => {
    expect(validateTargetUrl(url, internalHosts)).toBeInstanceOf(URL);
  });

  it("returns the parsed URL", () => {
    expect(validateTargetUrl("https://HOOKS.example.com/a?b=1", []).href).toBe("https://hooks.example.com/a?b=1");
  });

  it.each<[string, string, string[]]>([
    ["text", "not a url", []],
    ["ftp", "ftp://example.com/x", []],
    ["file", "file:///etc/passwd", []],
    ["javascript", "javascript:alert(1)", []],
    ["http to a public host", "http://example.com/x", []],
    ["http to a private IP not listed as internal", "http://127.0.0.1/x", []],
    ["http to a host that only resembles an internal one", "http://n8n.example.com/x", ["n8n"]],
    ["http to an underscore host that is not listed", "http://other_app:5678/x", ["n8n_app"]],
    ["a username and password", "https://user:pass@example.com/x", []],
    ["a username only", "https://user@example.com/x", []],
    ["credentials on an internal host", "http://user:pass@n8n/x", ["n8n"]],
    ["a backslash in the authority", "https://example.com\\@evil.test/x", []],
    ["backslashes as slashes", "https:\\\\example.com/x", []],
    ["a backslash in the path", "https://example.com/a\\b", []],
    ["an IPv6 zone id", "https://[fe80::1%25eth0]/x", []],
    ["a missing host", "https://", []],
    ["only a port", "https://:443/x", []],
    ["more than 2048 characters", `https://example.com/${"a".repeat(2048)}`, []],
  ])("rejects %s as invalid_url", (_, url, internalHosts) => {
    expect(codeOf(url, internalHosts)).toBe("invalid_url");
  });

  it.each([
    ["loopback", "https://127.0.0.1/x"],
    ["decimal loopback", "https://2130706433/x"],
    ["hex loopback", "https://0x7f000001/x"],
    ["octal loopback", "https://017700000001/x"],
    ["short loopback", "https://127.1/x"],
    ["cloud metadata", "https://169.254.169.254/latest/meta-data"],
    ["a private IPv4", "https://10.0.0.1/x"],
    ["CGNAT", "https://100.64.0.1/x"],
    ["IPv6 loopback", "https://[::1]/x"],
    ["mapped loopback", "https://[::ffff:127.0.0.1]/x"],
    ["unique local IPv6", "https://[fd00::1]/x"],
    ["NAT64 of a private IPv4", "https://[64:ff9b::10.0.0.1]/x"],
    ["broadcast", "https://255.255.255.255/x"],
  ])("rejects an IP literal for %s as blocked_address", (_, url) => {
    expect(codeOf(url)).toBe("blocked_address");
  });

  it("ignores internal entries the URL parser refuses, such as an IPv6 zone id", () => {
    const hosts = ["fe80::1%eth0", "[fe80::1%25eth0]", "n8n"];
    expect(validateTargetUrl("http://n8n:5678/webhook", hosts).hostname).toBe("n8n");
    expect(validateTargetUrl("https://hooks.example.com/x", hosts).hostname).toBe("hooks.example.com");
  });

  it("never puts the URL in the error", () => {    const url = "https://user:s3cret@private-host.example/token";
    let error: unknown;
    try {
      validateTargetUrl(url, []);
    } catch (caught) {
      error = caught;
    }
    expect((error as Error).message).toBe("invalid_url");
    expect(String(error)).not.toMatch(/s3cret|private-host|token/);
  });
});