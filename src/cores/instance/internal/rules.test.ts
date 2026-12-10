import { describe, expect, it } from "vitest";

import { canonicalHost, isForbiddenInternalHost } from "./rules";

describe("canonicalHost", () => {
  it.each(["n8n", "n8n_app", "n8n__app.compose_net", "api.internal.example", "a-b.c9", "10.0.0.5", "::1", "fd00::1", "xn--bcher-kva.example"])("keeps %s", (host) => {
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
    // An underscore only inside a label, and it does not turn a numeric last label into a name.
    "_n8n",
    "n8n_",
    "a._b",
    "n8n_app.123",
    "N8N_APP",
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

describe("isForbiddenInternalHost", () => {
  // Canonical forms, as canonicalHost stores them.
  it.each([
    "0.0.0.0",
    "::",
    "169.254.169.254",
    "169.254.0.1",
    "169.254.255.255",
    "::ffff:a9fe:a9fe", // ::ffff:169.254.169.254
    "::ffff:0:0", // ::ffff:0.0.0.0
    "metadata.google.internal",
  ])("forbids %s", (host) => {
    expect(canonicalHost(host)).toBe(host);
    expect(isForbiddenInternalHost(host)).toBe(true);
  });

  it.each(["n8n", "10.0.0.5", "169.253.255.255", "169.255.0.1", "fd00::1", "::1", "metadata.google.internal.example", "metadata"])(
    "allows %s",
    (host) => {
      expect(isForbiddenInternalHost(host)).toBe(false);
    },
  );
});

