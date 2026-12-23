import { describe, expect, it } from "vitest";

import { InvalidInputError, parseInput } from "@/platform/domain";

import { defaultFields, defineFormSchema, EMAIL_LABELS, missingLabels, visitorLabel, withBuiltinLabels, type DefineFormInput } from "./fields";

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
    // The last one fits the pattern, but every object has a property of that name.
    for (const key of ["Name", "1st", "a-b", "", "x".repeat(41), "constructor"]) expect(errorsOf(form(email, field(key)))).toEqual({ "fields.1.key": "invalid" });
    expect(parseInput(defineFormSchema, form(email, field("x".repeat(40))))).toBeTruthy();
    expect(errorsOf(form(email, field("a", { labels: { es: " ", en: "A" } })))).toEqual({ "fields.1.labels.es": "required" });
    expect(errorsOf(form(email, field("a", { labels: { es: "x".repeat(61), en: "A" } })))).toEqual({ "fields.1.labels.es": "too_long" });
    expect(errorsOf(form(email, field("a", { labels: { es: "A\nB", en: "A" } })))).toEqual({ "fields.1.labels.es": "invalid" });
  });

  it("refuses a missing locale, an unknown locale and an unknown type", () => {
    expect(errorsOf(form(email, field("a", { labels: { es: "A" } })))).toEqual({ "fields.1.labels.en": "invalid" });
    expect(errorsOf(form(email, field("a", { labels: { es: "A", en: "A", ja: "A" } })))).toEqual({ "fields.1.labels": "invalid" });
    expect(errorsOf(form(email, field("a", { type: "number" })))).toEqual({ "fields.1.type": "invalid" });
  });
});

describe("labels in the other visitor languages (LED-D3)", () => {
  it("are optional in the schema, and checked like the others when given", () => {
    const labels = { es: "Nombre", en: "Name", fr: " Nom ", it: "Nome" };
    expect(parseInput(defineFormSchema, form(email, field("name", { labels }))).fields[1]?.labels).toEqual({ es: "Nombre", en: "Name", fr: "Nom", it: "Nome" });
    expect(errorsOf(form(email, field("name", { labels: { es: "N", en: "N", de: " " } })))).toEqual({ "fields.1.labels.de": "required" });
    expect(errorsOf(form(email, field("name", { labels: { es: "N", en: "N", pt: "x".repeat(61) } })))).toEqual({ "fields.1.labels.pt": "too_long" });
  });

  it("are required for each language the bot offers beyond Spanish and English, field by field", () => {
    const fields = [{ labels: { es: "Correo", en: "Email", fr: "E-mail" } }, { labels: { es: "Nombre", en: "Name" } }];
    expect(missingLabels(fields, ["es", "en"])).toEqual({});
    expect(missingLabels(fields, ["fr", "es"])).toEqual({ "fields.1.labels.fr": "required" });
    expect(missingLabels(fields, ["es", "de", "it"])).toEqual({
      "fields.0.labels.de": "required",
      "fields.0.labels.it": "required",
      "fields.1.labels.de": "required",
      "fields.1.labels.it": "required",
    });
  });

  it("show the visitor their language's label, else the default language's, else the English one", () => {
    const name = { key: "name", labels: { es: "Nombre", en: "Name", fr: "Nom" } };
    expect(visitorLabel(name, "fr", "es")).toBe("Nom");
    expect(visitorLabel(name, "de", "es")).toBe("Nombre");
    expect(visitorLabel(name, "de", "fr")).toBe("Nom");
    expect(visitorLabel(name, "de", "it")).toBe("Name");
    expect(visitorLabel(name, "constructor", "it")).toBe("Name");
  });

  it("give the email field its built-in label in every language it has none of its own for", () => {
    const stored = { key: "email", labels: { es: "Correo", en: "Mail" } };
    expect(visitorLabel(stored, "de", "es")).toBe("E-Mail-Adresse");
    expect(visitorLabel(stored, "es", "es")).toBe("Correo");
    expect(withBuiltinLabels(stored).labels).toEqual({ ...EMAIL_LABELS, es: "Correo", en: "Mail" });
    expect(withBuiltinLabels({ key: "name", labels: { es: "N", en: "N" } }).labels).toEqual({ es: "N", en: "N" });
    expect(defaultFields[0]?.labels).toEqual(EMAIL_LABELS);
    expect(Object.keys(EMAIL_LABELS)).toEqual(["es", "en", "fr", "pt", "de", "it"]);
  });
});
