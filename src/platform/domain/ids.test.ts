import { describe, expect, it } from "vitest";

import { parseInput, type InvalidInputError } from "./errors";
import { uuidListSchema } from "./ids";

const A = "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11";
const B = "9d0f7a10-5b7e-4d0c-8a40-0c9d2b7f4e55";
const fieldsOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as InvalidInputError).fields;
  }
};

describe("uuidListSchema", () => {
  const schema = uuidListSchema(3);

  it("reads the ids without repeats and in lower case, in order", () => {
    expect(parseInput(schema, [A.toUpperCase(), B, A])).toEqual([A, B]);
    expect(parseInput(schema, [])).toEqual([]);
  });

  it("refuses a malformed id as invalid and a longer list as too_many, never echoing a value", () => {
    expect(fieldsOf(() => parseInput(schema, [A, "not-an-id"]))).toEqual({ "1": "invalid" });
    expect(fieldsOf(() => parseInput(schema, [A, B, "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c12", "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c13"]))).toEqual({ input: "too_many" });
    expect(fieldsOf(() => parseInput(schema, "x"))).toEqual({ input: "invalid" });
  });
});
