import { describe, expect, it } from "vitest";

import { InvalidInputError, parseInput } from "@/platform/domain";

import { defaultFields, defineFormSchema, type DefineFormInput } from "./fields";

const email = defaultFields[0]!;
const field = (key: string, extra: object = {}) => ({ key, labels: { es: "Nombre", en: "Name" }, type: "text", required: false, ...extra });

function errorsOf(input: unknown): Record<string, string> {
  try {
    parseInput(defineFormSchema, input);
  } catch (error) {
    if (error instanceof InvalidInputError) return error.fields;
    throw error;
  }
  return {};
}

const form = (...fields: unknown[]) => ({ enabled: true, fields });

describe("defineFormSchema", () => {
  it("accepts the email first and up to 12 fields, trimming the labels", () => {
    const fields = [email, field("name", { labels: { es: "  Nombre ", en: "Name" } }), ...Array.from({ length: 10 }, (_, i) => field(`extra_${i}`))];
    const parsed = parseInput(defineFormSchema, form(...fields)) satisfies DefineFormInput;
    expect(parsed.fields).toHaveLength(12);
    expect(parsed.fields[1]?.labels.es).toBe("Nombre");
  });

  it("refuses a 13th field", () => {
    const fields = [email, ...Array.from({ length: 12 }, (_, i) => field(`extra_${i}`))];
    expect(errorsOf(form(...fields))).toEqual({ fields: "too_many" });
  });

  it("refuses a form without its email first, or with the email changed, instead of adding it", () => {
    expect(errorsOf(form())).toEqual({ fields: "email_first" });
    expect(errorsOf(form(field("name")))).toEqual({ fields: "email_first" });
    expect(errorsOf(form(field("name"), email))).toEqual({ fields: "email_first" });
    expect(errorsOf(form({ ...email, type: "text" }))).toEqual({ "fields.0.type": "email_type" });
    expect(errorsOf(form({ ...email, required: false }))).toEqual({ "fields.0.required": "email_required" });
  });

  it("refuses repeated keys, keys outside the pattern and labels that are empty, long or hold control characters", () => {
    expect(errorsOf(form(email, field("name"), field("name")))).toEqual({ "fields.2.key": "duplicate" });
    for (const key of ["Name", "1st", "a-b", "", "x".repeat(41)]) expect(errorsOf(form(email, field(key)))).toEqual({ "fields.1.key": "invalid" });
    expect(parseInput(defineFormSchema, form(email, field("x".repeat(40))))).toBeTruthy();
    expect(errorsOf(form(email, field("a", { labels: { es: " ", en: "A" } })))).toEqual({ "fields.1.labels.es": "required" });
    expect(errorsOf(form(email, field("a", { labels: { es: "x".repeat(61), en: "A" } })))).toEqual({ "fields.1.labels.es": "too_long" });
    expect(errorsOf(form(email, field("a", { labels: { es: "A\nB", en: "A" } })))).toEqual({ "fields.1.labels.es": "invalid" });
  });

  it("refuses a missing locale, an unknown locale and an unknown type", () => {
    expect(errorsOf(form(email, field("a", { labels: { es: "A" } })))).toEqual({ "fields.1.labels.en": "invalid" });
    expect(errorsOf(form(email, field("a", { labels: { es: "A", en: "A", fr: "A" } })))).toEqual({ "fields.1.labels": "invalid" });
    expect(errorsOf(form(email, field("a", { type: "number" })))).toEqual({ "fields.1.type": "invalid" });
  });
});
