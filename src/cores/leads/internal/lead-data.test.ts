import { describe, expect, it } from "vitest";

import type { FormField } from "./fields";
import { normalizePhone, validateLeadData } from "./lead-data";

const field = (key: string, type: FormField["type"], required = false): FormField => ({ key, labels: { es: key, en: key }, type, required });
const form = [field("email", "email", true), field("name", "text"), field("phone", "phone"), field("note", "textarea")];

describe("normalizePhone", () => {
  it.each([
    ["+34 600-111.222", "+34600111222"],
    ["(+34) 600 111 222", "+34600111222"],
    ["0034 600 111 222", "+34600111222"],
    ["+123456", "+123456"],
    ["+" + "9".repeat(20), "+" + "9".repeat(20)],
  ])("turns %s into %s", (raw, expected) => expect(normalizePhone(raw)).toBe(expected));

  it.each(["600111222", "+12345", "+" + "9".repeat(21), "+34 6OO 111 222", "", "00", "++34600111222"])("refuses %j", (raw) =>
    expect(normalizePhone(raw)).toBeNull(),
  );
});

describe("validateLeadData", () => {
  it("keeps only the form's fields, trims, and derives the normalised email and phone", () => {
    const result = validateLeadData(form, {
      email: "  Ana.Perez@Example.COM ",
      name: " Ana ",
      phone: "0034 600 111 222",
      admin: "true",
      __proto__: "x",
      constructor: "y",
    });
    expect(result).toEqual({
      ok: true,
      data: { email: "Ana.Perez@Example.COM", name: "Ana", phone: "+34600111222" },
      emailNorm: "ana.perez@example.com",
      phoneNorm: "+34600111222",
    });
  });

  it("treats undefined, null and blank values as absent, and an absent required one as an error", () => {
    expect(validateLeadData(form, { email: "a@b.co", name: undefined, phone: null, note: "   " })).toMatchObject({
      ok: true,
      data: { email: "a@b.co" },
      phoneNorm: null,
    });
    expect(validateLeadData(form, { name: "Ana" })).toEqual({ ok: false, errors: { email: "required" } });
    expect(validateLeadData(form, { email: "  " })).toEqual({ ok: false, errors: { email: "required" } });
  });

  it("reports one code per field and never a value", () => {
    const result = validateLeadData(form, { email: "ana@localhost", phone: "600 111 222", name: "x".repeat(501), note: 42 });
    expect(result).toEqual({ ok: false, errors: { email: "invalid", name: "too_long", phone: "invalid", note: "invalid" } });
    expect(JSON.stringify(result)).not.toContain("localhost");
  });

  it("allows 500 characters in a field and 2000 in a textarea, no more", () => {
    expect(validateLeadData(form, { email: "a@b.co", name: "x".repeat(500), note: "y".repeat(2000) }).ok).toBe(true);
    expect(validateLeadData(form, { email: "a@b.co", note: "y".repeat(2001) })).toEqual({ ok: false, errors: { note: "too_long" } });
  });

  it.each(["ana@b", "ana@@b.co", "a na@b.co", "ana@b..co", "@b.co", "ana@-b.co", "ana\n@b.co", "ana@b.c\u0000o"])("refuses the email %j", (email) => {
    expect(validateLeadData(form, { email }).ok).toBe(false);
  });

  it("refuses control characters and broken surrogates, which Postgres would refuse, but allows line breaks in a textarea", () => {
    expect(validateLeadData(form, { email: "a@b.co", name: "A\nB" })).toEqual({ ok: false, errors: { name: "invalid" } });
    expect(validateLeadData(form, { email: "a@b.co", name: "A\u0000B" })).toEqual({ ok: false, errors: { name: "invalid" } });
    expect(validateLeadData(form, { email: "a@b.co", name: "A\ud800" })).toEqual({ ok: false, errors: { name: "invalid" } });
    expect(validateLeadData(form, { email: "a@b.co", note: "line 1\r\nline 2\ttab" }).ok).toBe(true);
    expect(validateLeadData(form, { email: "a@b.co", note: "bell\u0007" })).toEqual({ ok: false, errors: { note: "invalid" } });
  });

  it("takes the first phone field as the one people are found by", () => {
    const two = [field("email", "email", true), field("mobile", "phone"), field("office", "phone")];
    expect(validateLeadData(two, { email: "a@b.co", office: "+34 911 111 111", mobile: "+34 600 111 222" })).toMatchObject({ phoneNorm: "+34600111222" });
    expect(validateLeadData(two, { email: "a@b.co", office: "+34 911 111 111" })).toMatchObject({ phoneNorm: "+34911111111" });
  });
});
