import { describe, expect, it } from "vitest";

import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { describeError, describePathErrors, errorText } from "./_errors";

const en = dictionary("en");
const es = dictionary("es");

describe("errorText", () => {
  it("prefers the field's own wording, then the code's, then the generic text", () => {
    expect(errorText(en, "invalid", "accent")).toBe("Use #RRGGBB, with six digits after the hash, like #0891b2.");
    expect(errorText(en, "invalid", "panelName")).toBe("This value is not valid: check it.");
    expect(errorText(es, "required")).toBe("Rellena este campo.");
    expect(errorText(en, "no_such_code")).toBe("Something went wrong. Please try again.");
  });

  it("never reads a name inherited from Object as a code or a field (`?problem=constructor`)", () => {
    for (const code of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(errorText(en, code)).toBe("Something went wrong. Please try again.");
      expect(errorText(en, code, "accent")).toBe("Something went wrong. Please try again.");
      expect(errorText(en, code, code)).toBe("Something went wrong. Please try again.");
      // A field called like an inherited name falls back to the code's own text.
      expect(errorText(es, "required", code)).toBe("Rellena este campo.");
    }
  });
});

describe("describeError", () => {
  it("puts each known field's code on that field, a list item on its list, and the rest on the form", () => {
    const error = new InvalidInputError({ "internalHosts.3": "invalid", accent: "invalid", clientId: "invalid" });
    expect(describeError(en, error, ["accent", "internalHosts"])).toEqual({
      fields: {
        internalHosts: "One host per line, without scheme, port or path: n8n, tools.internal or 10.0.0.5.",
        accent: "Use #RRGGBB, with six digits after the hash, like #0891b2.",
      },
      form: "This value is not valid: check it.",
    });
  });

  it("words a reserved internal host on its field", () => {
    const error = new InvalidInputError({ "internalHosts.1": "reserved" });
    expect(describeError(es, error, ["internalHosts"])).toEqual({
      fields: {
        internalHosts:
          "No se puede usar 0.0.0.0, ::, 169.254.x.x ni metadata.google.internal como host interno: apuntan a esta máquina o al servicio de metadatos de la nube. Quita esa línea.",
      },
    });
  });

  it("translates other domain errors by code, a conflict on its field when one is named", () => {
    expect(describeError(es, new ConflictError("name_taken"), ["name"], { name_taken: "name" })).toEqual({
      fields: { name: "Ya hay un cliente con ese nombre: elige otro." },
    });
    expect(describeError(en, new NotFoundError())).toEqual({ fields: {}, form: "It no longer exists or you do not have access to it." });
    expect(describeError(en, new ForbiddenError())).toEqual({ fields: {}, form: "Your session has ended. Sign in again." });
  });

  it("leaves any other error to the caller, without exposing its message", () => {
    expect(describeError(en, new Error("duplicate key value violates unique constraint"))).toBeNull();
  });
});
// The editor's own entries: a list entry shows under its list, a text under its full path.
const target = (path: string) => (path.startsWith("texts.") || path === "domains.1" ? { key: path.startsWith("domains") ? "domains" : path } : undefined);

describe("describePathErrors", () => {
  it("keeps the full path of an error, so a field in one language does not hide the same field in another", () => {
    const error = new InvalidInputError({ "texts.es.aiNotice": "required", "texts.en.privacy": "too_long", "domains.1": "invalid", theme: "invalid" });
    expect(describePathErrors(en, error, target)).toEqual({
      fields: {
        "texts.es.aiNotice": "Fill in this field.",
        "texts.en.privacy": "It is too long: shorten it.",
        // The editor's action puts the refused entries in `{domain}`.
        domains: "Not valid: {domain}. Write only the domain name, without scheme, port or path, like example.com; IP addresses are not accepted.",
      },
      form: "This value is not valid: check it.",
    });
  });

  it("words an error with the dictionary field it names", () => {
    const error = new InvalidInputError({ name: "too_long" });
    expect(describePathErrors(en, error, () => ({ key: "name", wording: "appearanceName" }))).toEqual({
      fields: { name: "Use at most 80 characters." },
    });
  });

  it("describes any other domain error as describeError does", () => {
    expect(describePathErrors(en, new ConflictError("client_archived"), target, { client_archived: "clientId" })).toEqual({
      fields: { clientId: "The client is archived: restore it first." },
    });
    expect(describePathErrors(en, new Error("boom"), target)).toBeNull();
  });
});
