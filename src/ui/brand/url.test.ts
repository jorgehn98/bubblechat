import { describe, expect, it } from "vitest";

import { parseImageUrl } from "./url";

describe("parseImageUrl", () => {
  it.each([
    ["/brand/logo.svg", "/brand/logo.svg"],
    ["/uploads/logo.png?v=2", "/uploads/logo.png?v=2"],
    ["https://cdn.example/logo.svg", "https://cdn.example/logo.svg"],
    ["https://cdn.example:8443/a/logo.png#x", "https://cdn.example:8443/a/logo.png#x"],
  ])("accepts %s", (input, expected) => {
    expect(parseImageUrl(input)).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:image/svg+xml,<svg onload=alert(1)>",
    "http://cdn.example/logo.svg",
    "//evil.example/logo.svg",
    "/\\evil.example/logo.svg",
    "https://user:pass@cdn.example/logo.svg",
    "https://user@cdn.example/logo.svg",
    " https://cdn.example/logo.svg",
    "/logo.svg\n",
    "ftp://cdn.example/logo.svg",
    "logo.svg",
    "",
    null,
    undefined,
    42,
  ])("rejects %j", (input) => {
    expect(parseImageUrl(input)).toBeNull();
  });
});
