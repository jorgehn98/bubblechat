import { describe, expect, it } from "vitest";

import { InvalidInputError, parseInput } from "@/platform/domain";

import { headerAad, headersInputSchema, viewHeaders } from "./headers";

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

  it.each(["Host", "content-length", "Transfer-Encoding", "CONNECTION", "Keep-Alive", "TE", "Upgrade", "Trailer", "Proxy-Authorization", "proxy-x", "Content-Type", "idempotency-key"])(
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
  it("is bound to the bot and the lowercased name, so a ciphertext cannot move to another row or header", () => {
    expect(headerAad("bot-1", "X-Token")).toBe("led_forms:bot-1:header:x-token");
  });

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
