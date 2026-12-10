import { describe, expect, it } from "vitest";

import { themeCookie, themeFromCookies } from "./theme";

const jar = (values: Record<string, string>) => (name: string) => values[name];

describe("themeCookie", () => {
  it("adds Secure when the public URL is https and keeps the other attributes", () => {
    expect(themeCookie("bc-theme", "dark", { secure: true })).toBe(
      "bc-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
  });

  it("leaves Secure out over http", () => {
    expect(themeCookie("bc-theme", "dark", { secure: false })).toBe("bc-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax");
  });
});

describe("themeFromCookies", () => {
  it.each([
    [{ "bc-theme": "dark" }, { preference: "dark", resolved: "dark" }],
    [{ "bc-theme": "system", "bc-theme-resolved": "dark" }, { preference: "system", resolved: "dark" }],
    [{ "bc-theme": "system" }, { preference: "system", resolved: "light" }],
    [{}, { preference: "light", resolved: "light" }],
  ])("reads %j", (cookies, expected) => {
    expect(themeFromCookies(jar(cookies))).toEqual(expected);
  });

  it.each([
    '"><script>alert(1)</script>',
    "dark; Path=/",
    "DARK",
    " dark",
    "toString",
    "__proto__",
  ])("falls back to the default for the hostile value %j", (value) => {
    expect(themeFromCookies(jar({ "bc-theme": value, "bc-theme-resolved": value }))).toEqual({
      preference: "light",
      resolved: "light",
    });
  });

  it("never trusts a hostile resolved value with system", () => {
    expect(themeFromCookies(jar({ "bc-theme": "system", "bc-theme-resolved": "<b>dark</b>" })).resolved).toBe("light");
  });
});
