import { describe, expect, it } from "vitest";
import { z } from "zod";

import { InvalidInputError } from "@/platform/domain";

import type { NormalizedSchema } from "./contract";
import { inputToZod, normalizeInputSchema, readableSchema } from "./input-schema";

const normalize = (schema: unknown) => normalizeInputSchema(typeof schema === "string" ? schema : JSON.stringify(schema));
const problemOf = (schema: unknown): Record<string, string> => {
  try {
    normalize(schema);
  } catch (error) {
    if (error instanceof InvalidInputError) return error.fields;
    throw error;
  }
  throw new Error("accepted");
};
const rejected = (path: string) => ({ inputSchema: "invalid_schema", "inputSchema.path": path });
const object = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: "object", properties, ...extra });

// Three invented contracts, shaped like the ones the subset has to hold (TOL-D3).
const stockLookup = object({ stock_ref: { type: "string", description: "Product reference, as the catalogue shows it" } }, { required: ["stock_ref"] });
const sendDocs = object(
  {
    action: { type: "string", enum: ["send_brochure", "send_quote"] },
    email: { type: "string", format: "email", maxLength: 254 },
    reference: { type: "string" },
  },
  { required: ["action", "email", "reference"] },
);
const cutGuide = object(
  {
    shape: { type: "string", enum: ["round", "square", "oval"], description: "Shape of the piece" },
    width_mm: { type: "number", minimum: 10, maximum: 3000, description: "Optional: width in millimetres" },
    quantity: { type: "integer", minimum: 1, maximum: 100 },
    polished: { type: "boolean" },
  },
  { required: ["shape", "quantity"] },
);

describe("webhook input schema: what the subset accepts", () => {
  it.each([
    ["a single required string", stockLookup],
    ["an action, an email and a reference", sendDocs],
    ["a cut guide with a shape enum and optional measures", cutGuide],
  ])("accepts %s and normalizes it to itself plus the defaults", (_name, schema) => {
    const normalized = normalize(schema);
    expect(normalized.type).toBe("object");
    expect(normalized.additionalProperties).toBe(false);
    expect(normalized.required).toEqual((schema as Record<string, unknown>).required);
    expect(Object.keys(normalized.properties)).toEqual(Object.keys(schema.properties));
  });

  it("fills maxLength with 500 on a string, forces additionalProperties false, and drops title, description and $schema", () => {
    const normalized = normalize({
      $schema: "http://json-schema.org/draft-07/schema#",
      title: "Lookup",
      description: "root text",
      type: "object",
      properties: { sku: { type: "string", title: "SKU", description: "  The reference  " }, qty: { type: "integer", title: "Qty" } },
    });
    expect(normalized).toEqual({
      type: "object",
      properties: { sku: { type: "string", description: "The reference", maxLength: 500 }, qty: { type: "integer" } },
      required: [],
      additionalProperties: false,
    });
    expect(normalize({ ...stockLookup, additionalProperties: false }).additionalProperties).toBe(false);
  });

  it("keeps the order of the properties and accepts an empty description as none", () => {
    expect(Object.keys(normalize(object({ b: { type: "boolean" }, a: { type: "string", description: " " } })).properties)).toEqual(["b", "a"]);
    expect(normalize(object({ a: { type: "string", description: " " } })).properties.a).toEqual({ type: "string", maxLength: 500 });
  });
});

describe("webhook input schema: what it rejects, and where", () => {
  it.each([
    ["not JSON", "{ nope", ""],
    ["an array at the root", [], ""],
    ["a root that is not an object type", { type: "array", properties: { a: { type: "string" } } }, "/type"],
    ["a root without a type", { properties: { a: { type: "string" } } }, "/type"],
    ["a root keyword outside the subset", object({ a: { type: "string" } }, { patternProperties: {} }), "/patternProperties"],
    ["additionalProperties: true", object({ a: { type: "string" } }, { additionalProperties: true }), "/additionalProperties"],
    ["no properties", object({}), "/properties"],
    ["properties that is not an object", { type: "object", properties: [] }, "/properties"],
    ["21 properties", object(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`p${i}`, { type: "string" }]))), "/properties"],
    ["a property name outside the pattern", object({ "a-b": { type: "string" } }), "/properties/a-b"],
    ["a property named __proto__", '{"type":"object","properties":{"__proto__":{"type":"string"}}}', "/properties/__proto__"],
    ["a property named constructor", object({ constructor: { type: "string" } }), "/properties/constructor"],
    ["a property named toString", object({ toString: { type: "string" } }), "/properties/toString"],
    ["a property named hasOwnProperty", object({ hasOwnProperty: { type: "string" } }), "/properties/hasOwnProperty"],
    ["a property named valueOf", object({ valueOf: { type: "string" } }), "/properties/valueOf"],
    ["a property that is not an object", object({ a: "string" }), "/properties/a"],
    ["a property with no type", object({ a: { description: "x" } }), "/properties/a/type"],
    ["an object property (nested)", object({ a: { type: "object", properties: {} } }), "/properties/a/type"],
    ["an array property", object({ a: { type: "array", items: { type: "string" } } }), "/properties/a/type"],
    ["a type list", object({ a: { type: ["string", "null"] } }), "/properties/a/type"],
    ["a $ref", object({ a: { $ref: "#/$defs/x" } }), "/properties/a/type"],
    ["a $ref next to a type", object({ a: { type: "string", $ref: "#/$defs/x" } }), "/properties/a/$ref"],
    ["anyOf", object({ a: { type: "string", anyOf: [{ type: "string" }] } }), "/properties/a/anyOf"],
    ["oneOf", object({ a: { type: "string", oneOf: [] } }), "/properties/a/oneOf"],
    ["allOf", object({ a: { type: "string", allOf: [] } }), "/properties/a/allOf"],
    ["not", object({ a: { type: "string", not: {} } }), "/properties/a/not"],
    ["a pattern", object({ a: { type: "string", pattern: "^a+$" } }), "/properties/a/pattern"],
    ["an unknown keyword", object({ a: { type: "string", examples: ["x"] } }), "/properties/a/examples"],
    ["a default", object({ a: { type: "string", default: "x" } }), "/properties/a/default"],
    ["minimum on a string", object({ a: { type: "string", minimum: 1 } }), "/properties/a/minimum"],
    ["maxLength on a number", object({ a: { type: "number", maxLength: 3 } }), "/properties/a/maxLength"],
    ["format on a number", object({ a: { type: "number", format: "email" } }), "/properties/a/format"],
    ["a format other than email", object({ a: { type: "string", format: "uri" } }), "/properties/a/format"],
    ["enum on a boolean", object({ a: { type: "boolean", enum: [true] } }), "/properties/a/enum"],
    ["an empty enum", object({ a: { type: "string", enum: [] } }), "/properties/a/enum"],
    ["a 51-value enum", object({ a: { type: "string", enum: Array.from({ length: 51 }, (_, i) => `v${i}`) } }), "/properties/a/enum"],
    ["an enum value of another type", object({ a: { type: "string", enum: ["x", 2] } }), "/properties/a/enum/1"],
    ["an enum value longer than maxLength", object({ a: { type: "string", maxLength: 3, enum: ["abc", "abcd"] } }), "/properties/a/enum/1"],
    ["a fractional integer enum value", object({ a: { type: "integer", enum: [1, 1.5] } }), "/properties/a/enum/1"],
    ["maxLength above 2000", object({ a: { type: "string", maxLength: 2001 } }), "/properties/a/maxLength"],
    ["maxLength 0", object({ a: { type: "string", maxLength: 0 } }), "/properties/a/maxLength"],
    ["a fractional maxLength", object({ a: { type: "string", maxLength: 1.5 } }), "/properties/a/maxLength"],
    ["a minimum that is not a number", object({ a: { type: "number", minimum: "1" } }), "/properties/a/minimum"],
    ["a minimum above the maximum", object({ a: { type: "number", minimum: 5, maximum: 1 } }), "/properties/a/maximum"],
    ["a description over 500 characters", object({ a: { type: "string", description: "x".repeat(501) } }), "/properties/a/description"],
    ["a description holding a NUL", object({ a: { type: "string", description: "a\u0000b" } }), "/properties/a/description"],
    ["a description that is not text", object({ a: { type: "string", description: 3 } }), "/properties/a/description"],
    ["required that is not a list", object({ a: { type: "string" } }, { required: "a" }), "/required"],
    ["required naming a missing property", object({ a: { type: "string" } }, { required: ["b"] }), "/required/0"],
    ["required naming one twice", object({ a: { type: "string" } }, { required: ["a", "a"] }), "/required/1"],
  ])("refuses %s", (_name, schema, path) => {
    expect(problemOf(schema)).toEqual(rejected(path));
  });

  it("refuses a text of more than 32,000 characters and escapes the pointer of a keyword with a slash", () => {
    expect(problemOf(" ".repeat(32_001))).toEqual(rejected(""));
    expect(problemOf(object({ a: { type: "string", "x/y~z": 1 } }))).toEqual(rejected("/properties/a/x~1y~0z"));
  });
});

const zodOf = (schema: unknown) => inputToZod(normalize(schema));

describe("webhook input schema: the Zod it becomes", () => {
  it("accepts a valid call and refuses what the schema does not allow", () => {
    const zod = zodOf(cutGuide);
    expect(zod.safeParse({ shape: "round", quantity: 3 }).success).toBe(true);
    expect(zod.safeParse({ shape: "round", quantity: 3, width_mm: 10.5, polished: false }).success).toBe(true);
    const bads = [
      {},
      { shape: "round" },
      { shape: "triangle", quantity: 1 },
      { shape: "round", quantity: 1.5 },
      { shape: "round", quantity: 0 },
      { shape: "round", quantity: 101 },
      { shape: "round", quantity: 1, width_mm: 9 },
      { shape: "round", quantity: 1, width_mm: Number.NaN },
      { shape: "round", quantity: 1, polished: "yes" },
      { shape: "round", quantity: 1, extra: 1 },
      null,
      "text",
    ];
    expect(bads.filter((bad) => zod.safeParse(bad).success)).toEqual([]);
  });

  it("checks the length of an email before its format, so a long text never reaches the pattern", () => {
    const zod = zodOf(object({ email: { type: "string", format: "email", maxLength: 20 } }));
    const issues = zod.safeParse({ email: `${"x".repeat(200)} not an email` }).error?.issues.map((issue) => issue.code);
    expect(issues).toEqual(["too_big"]);
    expect(zod.safeParse({ email: "not an email" }).error?.issues.map((issue) => issue.code)).toEqual(["invalid_format"]);
  });

  it("emits the email as format, pattern and maxLength, and an integer without bounds as safe-integer minimum and maximum", () => {
    const json = z.toJSONSchema(zodOf(object({ email: { type: "string", format: "email", maxLength: 50 }, n: { type: "integer" }, x: { type: "number" } }))) as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(json.properties.email).toMatchObject({ type: "string", format: "email", maxLength: 50, pattern: expect.any(String) });
    expect(json.properties.n).toEqual({ type: "integer", minimum: -9_007_199_254_740_991, maximum: 9_007_199_254_740_991 });
    expect(json.properties.x).toEqual({ type: "number" });
  });

  it("checks an email, the length of a string and a numeric enum", () => {
    const zod = zodOf(object({ email: { type: "string", format: "email" }, note: { type: "string", maxLength: 5 }, size: { type: "integer", enum: [1, 2, 3] } }, { required: ["email"] }));
    expect(zod.safeParse({ email: "ana@example.com", note: "12345", size: 2 }).success).toBe(true);
    expect(zod.safeParse({ email: "not-an-email" }).success).toBe(false);
    expect(zod.safeParse({ email: "ana@example.com", note: "123456" }).success).toBe(false);
    expect(zod.safeParse({ email: "ana@example.com", size: 4 }).success).toBe(false);
  });

  it("tells the model what to send: types, descriptions, enums, bounds and the required list", () => {
    const json = z.toJSONSchema(zodOf(cutGuide)) as { properties: Record<string, Record<string, unknown>>; required: string[]; additionalProperties: unknown };
    expect(json.required.toSorted()).toEqual(["quantity", "shape"]);
    expect(json.additionalProperties).toBe(false);
    expect(json.properties.shape).toMatchObject({ enum: ["round", "square", "oval"], description: "Shape of the piece" });
    expect(json.properties.width_mm).toMatchObject({ type: "number", minimum: 10, maximum: 3000, description: "Optional: width in millimetres" });
    expect(json.properties.quantity).toMatchObject({ type: "integer" });
  });

  it("is built from the stored form alone, so a stored row needs no text", () => {
    const stored: NormalizedSchema = JSON.parse(JSON.stringify(normalize(stockLookup)));
    expect(inputToZod(stored).safeParse({ stock_ref: "AB-1" }).success).toBe(true);
  });
});

describe("readableSchema", () => {
  it("shows the stored schema with each keyword in the order a person writes it, whatever order jsonb kept", () => {
    // Keys as jsonb returns them: shortest first.
    const stored = {
      type: "object",
      required: ["qty"],
      properties: { qty: { type: "integer", maximum: 9, minimum: 1, description: "Units" } },
      additionalProperties: false,
    } as NormalizedSchema;
    const shown = JSON.parse(readableSchema(stored)) as Record<string, unknown>;

    expect(Object.keys(shown)).toEqual(["type", "properties", "required", "additionalProperties"]);
    expect(Object.keys((shown.properties as Record<string, object>).qty ?? {})).toEqual(["type", "description", "minimum", "maximum"]);
    expect(normalizeInputSchema(readableSchema(stored))).toEqual(stored);
  });
});
