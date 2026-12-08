import { describe, expect, it } from "vitest";

import { LOCALE_COOKIE } from "@/platform/i18n";

import { localeSwitch } from "./switch";

describe("localeSwitch", () => {
  it("sets the locale cookie and returns to the page, query included", () => {
    expect(localeSwitch("en", "/clients?status=all", false)).toEqual({
      location: "/clients?status=all",
      cookie: {
        name: LOCALE_COOKIE,
        value: "en",
        options: { path: "/", maxAge: 31536000, sameSite: "lax", httpOnly: true, secure: false },
      },
    });
  });

  it("marks the cookie Secure behind https", () => {
    expect(localeSwitch("es", "/", true).cookie?.options.secure).toBe(true);
  });

  it.each(["fr", "EN", "", "en;", null])("sets no cookie for an unsupported locale (%s)", (to) => {
    expect(localeSwitch(to, "/login", false)).toEqual({ location: "/login" });
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "clients", null])(
    "never leaves the instance: %s goes to the start",
    (next) => {
      expect(localeSwitch("en", next, false).location).toBe("/");
    },
  );
});