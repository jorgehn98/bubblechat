import { describe, expect, it } from "vitest";

import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { describeError, errorText } from "./_errors";

const en = dictionary("en");
const es = dictionary("es");

describe("errorText", () => {
  it("prefers the field's own wording, then the code's, then the generic text", () => {
    expect(errorText(en, "invalid", "accent")).toBe("Use #RRGGBB, with six digits after the hash, like #0891b2.");
    expect(errorText(en, "invalid", "panelName")).toBe("This value is not valid: check it.");
    expect(errorText(es, "required")).toBe("Rellena este campo.");
    expect(errorText(en, "no_such_code")).toBe("Something went wrong. Please try again.");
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