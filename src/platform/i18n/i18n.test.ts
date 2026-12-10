import { describe, expect, it } from "vitest";

import { en, type Messages } from "./en";
import { plural, resolveLocale, t } from "./index";

describe("t", () => {
  it("returns the message of the locale", () => {
    expect(t("es", "actions.save")).toBe("Guardar");
    expect(t("en", "actions.save")).toBe("Save");
  });

  it("interpolates named placeholders and keeps unknown ones", () => {
    expect(t("en", "errors.tooLong", { max: 80 })).toBe("Use at most 80 characters.");
    expect(t("es", "errors.tooLong", { max: "80" })).toBe("Usa como máximo 80 caracteres.");
    expect(t("en", "errors.tooLong", { min: 1 })).toBe("Use at most {max} characters.");
  });
});

describe("plural", () => {
  const forms = { one: "1 client", other: "{count} clients" };
  it("picks the form by the locale's rules and formats the count for it", () => {
    expect(plural("en", forms, 1)).toBe("1 client");
    expect(plural("en", forms, 0)).toBe("0 clients");
    expect(plural("es", { one: "1 cliente", other: "{count} clientes" }, 12500)).toBe("12.500 clientes");
  });
});

describe("resolveLocale", () => {
  it.each<[string, { cookie?: string; acceptLanguage?: string }, string]>([
    ["defaults to es", {}, "es"],
    ["takes a supported cookie", { cookie: "en", acceptLanguage: "es-ES" }, "en"],
    ["ignores an unsupported cookie", { cookie: "fr", acceptLanguage: "en-US,en;q=0.9" }, "en"],
    ["matches the primary subtag", { acceptLanguage: "en-GB" }, "en"],
    ["orders by q-value", { acceptLanguage: "es;q=0.4, en;q=0.8" }, "en"],
    ["skips unsupported languages", { acceptLanguage: "fr-FR, de;q=0.9, en;q=0.5" }, "en"],
    ["ignores q=0", { acceptLanguage: "en;q=0, fr" }, "es"],
    ["keeps header order on equal q", { acceptLanguage: "en, es" }, "en"],
    ["falls back on a wildcard", { acceptLanguage: "*" }, "es"],
  ])("%s", (_, input, expected) => {
    expect(resolveLocale(input)).toBe(expected);
  });
});

// @ts-expect-error an unknown message key is a type error
const unknownKey = () => t("es", "actions.nope");

describe("dictionaries", () => {
  it("are checked by type: es must have exactly the keys of en", () => {
    // Compile-time assertions, enforced by `pnpm typecheck`.
    // @ts-expect-error a missing key is a type error
    const missing: Messages = { app: { name: "x" }, actions: { save: "", cancel: "", delete: "", retry: "" } };
    const extra: Messages = {
      ...en,
      // @ts-expect-error an extra key is a type error
      unknown: { key: "" },
    };
    expect([missing, extra, unknownKey]).toHaveLength(3);
  });
});