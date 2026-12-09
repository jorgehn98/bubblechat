import { describe, expect, it } from "vitest";

import { isPublicPanelPath, safeNextPath } from "./paths";

describe("isPublicPanelPath", () => {
  it("lets the login and source pages and the language switch through without a session", () => {
    expect(isPublicPanelPath("/login")).toBe(true);
    expect(isPublicPanelPath("/source")).toBe(true);
    expect(isPublicPanelPath("/locale")).toBe(true);
  });

  it.each(["/", "/clients", "/login/x", "/loginx", "/sources", "/Login"])("keeps %s behind the session", (path) => {
    expect(isPublicPanelPath(path)).toBe(false);
  });
});

describe("safeNextPath", () => {
  // A non-ASCII character is percent-encoded by a URL parser but may be kept raw in a header.
  it.each(["/€", "/clientes/ñ", "/a b", "/\u00a0", "/\u2028"])("keeps to printable ASCII: rejects %j", (path) => {
    expect(safeNextPath(path)).toBeNull();
  });

  it("keeps a same-origin path with its query", () => {
    expect(safeNextPath("/clients?page=2")).toBe("/clients?page=2");
    expect(safeNextPath("/")).toBe("/");
  });

  // Absolute and protocol-relative URLs, and paths browsers would read as one.
  it.each([
    "https://evil.com",
    "//evil.com",
    "///evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "/\t/evil.com",
    "javascript:alert(1)",
    "clients",
    "",
  ])("rejects %j", (value) => {
    expect(safeNextPath(value)).toBeNull();
  });
});