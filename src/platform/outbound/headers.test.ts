import { describe, expect, it } from "vitest";

import { InvalidInputError, parseInput } from "@/platform/domain";

import { headersInputSchema, toStoredHeaders, viewHeaders } from "./headers";

function errorsOf(input: unknown): Record<string, string> {
  try {
    parseInput(headersInputSchema, input);
  } catch (error) {
    if (error instanceof InvalidInputError) return error.fields;
    throw error;
  }
  return {};
}

const header = (name: string, extra: object = {}) => ({ name, value: "v", secret: false, ...extra });

describe("webhook header names", () => {
  it("accepts HTTP tokens", () => {
    expect(errorsOf([header("Authorization"), header("X-Api-Key", { secret: true }), header("x_custom.1")])).toEqual({});
  });

  it.each(["Host", "content-length", "Transfer-Encoding", "CONNECTION", "Keep-Alive", "TE", "Upgrade", "Trailer", "Proxy-Authorization", "proxy-x", "Content-Type", "idempotency-key", "X-BubbleChat-Test"])(
    "refuses the reserved header %s",
    (name) => expect(errorsOf([header(name)])).toEqual({ "0.name": "forbidden" }),
  );

  it.each(["X Token", "X:Token", "X-Tökén", "a/b", ""])("refuses the name %j", (name) => {
    expect(Object.values(errorsOf([header(name)]))).toHaveLength(1);
  });

  it("refuses a repeated name in any case and more than 10 headers", () => {
    expect(errorsOf([header("X-Token"), header("x-token")])).toEqual({ "1.name": "duplicate" });
    expect(errorsOf(Array.from({ length: 11 }, (_, i) => header(`X-${i}`)))).toEqual({ input: "too_many" });
  });
});

describe("secret headers", () => {
  it("shows a secret as configured and never its value or ciphertext", () => {
    const shown = viewHeaders([
      { name: "X-Token", secret: true, valueEnc: "v1:cipher" },
      { name: "X-Env", secret: false, value: "prod" },
    ]);
    expect(shown).toEqual([
      { name: "X-Token", secret: true, configured: true },
      { name: "X-Env", secret: false, value: "prod" },
    ]);
    expect(JSON.stringify(shown)).not.toContain("cipher");
  });
});

const aad = (name: string) => `test:${name.toLowerCase()}`;
const missingSecretFields = (missing?: string) => {
  try {
    toStoredHeaders([{ name: "X-Token", secret: true }], [], aad, missing);
  } catch (error) {
    return (error as InvalidInputError).fields;
  }
};

describe("keeping or missing a secret", () => {
  it("keeps the ciphertext of the stored secret of the same name, in any case, when no new value comes", () => {
    const stored = [{ name: "X-Token", secret: true, valueEnc: "v1:cipher" }];
    expect(toStoredHeaders([{ name: "x-token", secret: true }], stored, aad)).toEqual([{ name: "x-token", secret: true, valueEnc: "v1:cipher" }]);
  });

  it("does not take an empty value for keeping the stored secret: it was meant to be typed", () => {
    const stored = [{ name: "X-Token", secret: true, valueEnc: "v1:cipher" }];
    for (const value of ["", "  "]) {
      expect(() => toStoredHeaders([{ name: "X-Token", secret: true, value }], stored, aad)).toThrow(
        expect.objectContaining({ fields: { "headers.0.value": "required" } }),
      );
    }
  });

  it("answers required, or the caller's code, for a secret with nothing to keep", () => {
    expect(missingSecretFields()).toEqual({ "headers.0.value": "required" });
    expect(missingSecretFields("secrets_reentry_required")).toEqual({ "headers.0.value": "secrets_reentry_required" });
  });
});
