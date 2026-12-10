import { describe, expect, it } from "vitest";

import { LOCALE_COOKIE } from "@/platform/i18n";

import { localeSwitch } from "./switch";

describe("localeSwitch", () => {
  it("sets the locale cookie and returns to the page, query included", () => {
    expect(localeSwitch("en", "/clients?status=all", { https: false, site: "same-origin" })).toEqual({
      location: "/clients?status=all",
      cookie: {
        name: LOCALE_COOKIE,
        value: "en",
        options: { path: "/", maxAge: 31536000, sameSite: "lax", httpOnly: true, secure: false },
      },
    });
  });

  it("sets no cookie for a request another site started, and still sends it on", () => {
    expect(localeSwitch("en", "/clients", { https: false, site: "cross-site" })).toEqual({ location: "/clients" });
    // Typed in the address bar or opened from a bookmark: no initiator site.
    expect(localeSwitch("en", "/clients", { https: false, site: "none" }).cookie?.value).toBe("en");
  });

  it("marks the cookie Secure behind https", () => {
    expect(localeSwitch("es", "/", { https: true, site: null }).cookie?.options.secure).toBe(true);
  });

  it.each(["fr", "EN", "", "en;", null])("sets no cookie for an unsupported locale (%s)", (to) => {
    expect(localeSwitch(to, "/login", { https: false, site: "same-origin" })).toEqual({ location: "/login" });
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "clients", null])(
    "never leaves the instance: %s goes to the start",
    (next) => {
      expect(localeSwitch("en", next, { https: false, site: "same-origin" }).location).toBe("/");
    },
  );
});