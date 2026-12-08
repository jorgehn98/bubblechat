import { z } from "zod";
import { describe, expect, it } from "vitest";

import { InvalidInputError, isUuid, parseInput } from "./errors";

describe("parseInput", () => {
  const schema = z.strictObject({ name: z.string().max(3, "too_long"), age: z.number() });

  it("reports each invalid field with the schema's code, or invalid, and never the value", () => {
    const error = (() => {
      try {
        parseInput(schema, { name: "secret-value", age: "x", extra: 1 });
      } catch (e) {
        return e;
      }
    })() as InvalidInputError;
    expect(error).toBeInstanceOf(InvalidInputError);
    expect(error.fields).toEqual({ name: "too_long", age: "invalid", input: "invalid" });
    expect(error.message).toBe("invalid_input");
  });
});

describe("isUuid", () => {
  it("accepts uuids only", () => {
    expect(isUuid("6f1c1f3e-8d2b-4c3a-9e7f-0a1b2c3d4e5f")).toBe(true);
    expect(isUuid("6f1c1f3e-8d2b-4c3a-9e7f-0a1b2c3d4e5")).toBe(false);
    expect(isUuid("' or 1=1 --")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});
