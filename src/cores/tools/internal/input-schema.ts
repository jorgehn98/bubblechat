import { z, type ZodType } from "zod";

import { InvalidInputError } from "@/platform/domain";

import type { NormalizedProperty, NormalizedSchema, PropertyType } from "./contract";
import { PROPERTY_NAME, TOOL_LIMITS } from "./limits";

/** One problem of the admin's JSON Schema: where it is, as a JSON Pointer (`/properties/foo/pattern`; empty for the whole text). */
class SchemaProblem extends Error {
  constructor(readonly path: string) {
    super("invalid_schema");
  }
}

const pointer = (path: readonly (string | number)[]) => path.map((part) => `/${String(part).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
const fail = (...path: (string | number)[]): never => {
  throw new SchemaProblem(pointer(path));
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const has = (object: Record<string, unknown>, key: string) => Object.hasOwn(object, key);
// jsonb refuses a NUL and a lone surrogate, so a text holding one must never reach the table.
const sound = (text: string) => text.isWellFormed() && !text.includes("\0");

/** Names that would not stay plain keys of an object: `__proto__`, `constructor`, `toString`, `hasOwnProperty`… */
export const isPropertyName = (name: string) => PROPERTY_NAME.test(name) && !(name in Object.prototype);

const ROOT_KEYS = new Set(["type", "properties", "required", "additionalProperties"]);
// Accepted and dropped: they say nothing the model or the validation needs.
const ROOT_DROPPED = ["$schema", "title", "description"];
const KEYWORDS: Record<PropertyType, ReadonlySet<string>> = {
  string: new Set(["type", "description", "title", "enum", "format", "maxLength"]),
  number: new Set(["type", "description", "title", "enum", "minimum", "maximum"]),
  integer: new Set(["type", "description", "title", "enum", "minimum", "maximum"]),
  boolean: new Set(["type", "description", "title"]),
};

function onlyKeys(object: Record<string, unknown>, allowed: ReadonlySet<string>, path: (string | number)[]): void {
  for (const key of Object.keys(object)) if (!allowed.has(key)) fail(...path, key);
}

function description(raw: Record<string, unknown>, path: (string | number)[]): string | undefined {
  if (!has(raw, "description")) return undefined;
  const value = raw.description;
  if (typeof value !== "string" || value.length > TOOL_LIMITS.propertyDescriptionMax || !sound(value)) return fail(...path, "description");
  return value.trim() === "" ? undefined : value.trim();
}

function bound(raw: Record<string, unknown>, key: "minimum" | "maximum", path: (string | number)[]): number | undefined {
  if (!has(raw, key)) return undefined;
  const value = raw[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fail(...path, key);
}

function enumOf<T extends string | number>(raw: Record<string, unknown>, path: (string | number)[], accepts: (value: unknown) => value is T): T[] | undefined {
  if (!has(raw, "enum")) return undefined;
  const values = raw.enum;
  if (!Array.isArray(values) || values.length < 1 || values.length > TOOL_LIMITS.maxEnumValues) return fail(...path, "enum");
  values.forEach((value, index) => {
    if (!accepts(value)) fail(...path, "enum", index);
  });
  return values as T[];
}

function normalizeProperty(raw: unknown, path: (string | number)[]): NormalizedProperty {
  if (!isObject(raw)) return fail(...path);
  const type = raw.type;
  if (type !== "string" && type !== "number" && type !== "integer" && type !== "boolean") return fail(...path, "type");
  onlyKeys(raw, KEYWORDS[type], path);
  const text = description(raw, path);
  const base = text === undefined ? {} : { description: text };
  if (type === "boolean") return { type, ...base };
  if (type === "string") {
    let maxLength: number = TOOL_LIMITS.defaultMaxLength;
    if (has(raw, "maxLength")) {
      const value = raw.maxLength;
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > TOOL_LIMITS.maxMaxLength) return fail(...path, "maxLength");
      maxLength = value;
    }
    if (has(raw, "format") && raw.format !== "email") return fail(...path, "format");
    const values = enumOf(raw, path, (value): value is string => typeof value === "string" && value.length <= maxLength && sound(value));
    return { type, ...base, ...(values && { enum: values }), ...(has(raw, "format") && { format: "email" as const }), maxLength };
  }
  const minimum = bound(raw, "minimum", path);
  const maximum = bound(raw, "maximum", path);
  if (minimum !== undefined && maximum !== undefined && minimum > maximum) return fail(...path, "maximum");
  const values = enumOf(raw, path, (value): value is number => (type === "integer" ? Number.isSafeInteger(value) : typeof value === "number" && Number.isFinite(value)));
  return { type, ...base, ...(values && { enum: values }), ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }) };
}

function normalize(text: string): NormalizedSchema {
  if (text.length > TOOL_LIMITS.maxSchemaChars) return fail();
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return fail();
  }
  if (!isObject(root)) return fail();
  onlyKeys(root, new Set([...ROOT_KEYS, ...ROOT_DROPPED]), []);
  if (root.type !== "object") return fail("type");
  if (has(root, "additionalProperties") && root.additionalProperties !== false) return fail("additionalProperties");
  const raw = root.properties;
  if (!isObject(raw)) return fail("properties");
  const names = Object.keys(raw);
  if (names.length < 1 || names.length > TOOL_LIMITS.maxProperties) return fail("properties");
  const properties = Object.fromEntries(
    names.map((name) => {
      if (!isPropertyName(name)) return fail("properties", name);
      return [name, normalizeProperty(raw[name], ["properties", name])];
    }),
  );
  let required: string[] = [];
  if (has(root, "required")) {
    const list = root.required;
    if (!Array.isArray(list)) return fail("required");
    list.forEach((name, index) => {
      if (typeof name !== "string" || !has(properties, name) || list.indexOf(name) !== index) fail("required", index);
    });
    required = list as string[];
  }
  return { type: "object", properties, required, additionalProperties: false };
}

/**
 * The admin's JSON Schema text as the normalized subset (TOL-D3): a flat object of string, number, integer and
 * boolean properties. Anything else is `InvalidInputError` with `inputSchema: "invalid_schema"` and, in
 * `"inputSchema.path"`, the JSON Pointer of the problem (a JSON Pointer, not a code).
 */
// jsonb stores keys by length, then bytes: rebuild the order a person writes a schema in before showing it.
const PROPERTY_ORDER = ["type", "description", "enum", "format", "minimum", "maximum", "maxLength"] as const;

/** The stored schema as indented JSON in a readable key order (the property names keep jsonb's order). */
export function readableSchema(schema: NormalizedSchema): string {
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([name, property]) => {
      const fields = property as Record<string, unknown>;
      return [name, Object.fromEntries(PROPERTY_ORDER.filter((key) => fields[key] !== undefined).map((key) => [key, fields[key]]))];
    }),
  );
  return JSON.stringify({ type: schema.type, properties, required: schema.required, additionalProperties: schema.additionalProperties }, null, 2);
}

export function normalizeInputSchema(text: string): NormalizedSchema {
  try {
    return normalize(text);
  } catch (error) {
    if (!(error instanceof SchemaProblem)) throw error;
    throw new InvalidInputError({ inputSchema: "invalid_schema", "inputSchema.path": error.path });
  }
}

function propertyToZod(property: NormalizedProperty): ZodType {
  let schema: ZodType;
  switch (property.type) {
    case "boolean":
      schema = z.boolean();
      break;
    case "string":
      // The length goes first and stops the rest (`abort`), so the email pattern never runs on a long text.
      schema = property.enum
        ? z.literal(property.enum)
        : property.format === "email"
          ? z.string().max(property.maxLength, { abort: true }).email()
          : z.string().max(property.maxLength);
      break;
    default: {
      if (property.enum) {
        schema = z.literal(property.enum);
        break;
      }
      let number = property.type === "integer" ? z.int() : z.number();
      if (property.minimum !== undefined) number = number.min(property.minimum);
      if (property.maximum !== undefined) number = number.max(property.maximum);
      schema = number;
    }
  }
  return property.description === undefined ? schema : schema.describe(property.description);
}

/** The Zod that validates a call's input and, as JSON Schema, tells the model what to send. Strict: an unknown key is refused. */
export function inputToZod(schema: NormalizedSchema): ZodType<Record<string, unknown>> {
  const required = new Set(schema.required);
  const shape = Object.fromEntries(
    Object.entries(schema.properties).map(([name, property]) => {
      const zod = propertyToZod(property);
      return [name, required.has(name) ? zod : zod.optional()];
    }),
  );
  return z.strictObject(shape);
}
