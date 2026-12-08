import { APICallError } from "ai";
import { describe, expect, it } from "vitest";

import { modelErrorCode } from "./internal/errors";

describe("modelErrorCode", () => {
  it.each([
    ["an HTTP error", new APICallError({ message: "No providers for Ana", url: "http://x", requestBodyValues: { messages: ["Ana"] }, statusCode: 429 }), "http_429"],
    ["an in-stream error code", { code: 502, message: "Provider returned error" }, "upstream_502"],
    ["a code that prints in exponent form", { code: 1e21 }, "unknown"],
    ["a string code", { code: "ECONNRESET" }, "ECONNRESET"],
    ["an error whose name is not a code", Object.assign(new Error("x"), { name: "Bad name: Ana" }), "unknown"],
    ["anything else", "Ana", "unknown"],
  ])("maps %s to %s", (_, error, code) => {
    expect(modelErrorCode(error)).toBe(code);
  });
});