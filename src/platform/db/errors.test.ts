import { describe, expect, it } from "vitest";

import { safeErrorCode } from "./errors";

describe("safeErrorCode", () => {
  it("prefers the SQLSTATE of the cause, as drizzle wraps driver errors", () => {
    const error = Object.assign(new Error("Failed query: insert ... params: ana@example.com"), {
      cause: { code: "23505" },
    });
    expect(safeErrorCode(error)).toBe("23505");
  });

  it("uses the error's own code, then its class name", () => {
    expect(safeErrorCode(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }))).toBe(
      "ECONNREFUSED",
    );
    expect(safeErrorCode(new TypeError("value ana@example.com"))).toBe("TypeError");
    expect(safeErrorCode("ana@example.com")).toBe("unknown");
  });

  it("ignores a code that is not a code", () => {
    expect(safeErrorCode(Object.assign(new Error("x"), { code: "ana lopez <ana@example.com>" }))).toBe("Error");
  });
});