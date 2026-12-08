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