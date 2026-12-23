import { describe, expect, it } from "vitest";

import { InvalidInputError, parseInput } from "@/platform/domain";

import { alertBodySchema } from "./body";

const minimal = { level: "error", source: "n8n", title: "Workflow failed" };
/** An http URL of exactly `length` characters. */
const urlOf = (length: number) => `https://n8n.example.com/${"a".repeat(length - "https://n8n.example.com/".length)}`;

/** The fields and codes a body is refused with, or null when it is accepted. */
function refusal(body: unknown): Record<string, string> | null {
  try {
    parseInput(alertBodySchema, body);
    return null;
  } catch (error) {
    if (error instanceof InvalidInputError) return error.fields;
    throw error;
  }
}

const at = (value: string) => parseInput(alertBodySchema, { ...minimal, at: value }).at;

describe("the body of an alert", () => {
  it("takes the three levels, warning as warn, and every optional field", () => {
    expect(parseInput(alertBodySchema, { ...minimal, level: "warning" }).level).toBe("warn");
    expect(parseInput(alertBodySchema, { ...minimal, level: "info" }).level).toBe("info");
    const botId = "0b6d4a52-8c43-4d36-9a35-2f1e8f1b7c11";
    expect(
      parseInput(alertBodySchema, {
        ...minimal,
        detail: "Sheet «Orders» could not be read",
        url: "https://n8n.example.com/workflow/12/executions/345",
        at: "2026-12-13T10:15:00+01:00",
        botId,
      }),
    ).toEqual({
      level: "error",
      source: "n8n",
      title: "Workflow failed",
      detail: "Sheet «Orders» could not be read",
      url: "https://n8n.example.com/workflow/12/executions/345",
      at: new Date("2026-12-13T09:15:00Z"),
      botId,
    });
  });

  it("trims the text and drops control characters other than tab and line feed", () => {
    const parsed = parseInput(alertBodySchema, { ...minimal, title: "  Bad\u0000 row\u0007  ", detail: "line 1\r\nline 2\tend\u009b\u007f" });
    expect(parsed.title).toBe("Bad row");
    expect(parsed.detail).toBe("line 1\nline 2\tend");
    // Nothing left after cleaning: a required field is missing, an optional one is absent.
    expect(refusal({ ...minimal, title: "\u0000 \u0001" })).toEqual({ title: "required" });
    expect(parseInput(alertBodySchema, { ...minimal, detail: " \u0000 " }).detail).toBeNull();
  });

  it("drops the bidirectional controls and keeps the joiners of emoji", () => {
    const bidi = "\u061C\u200E\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069";
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    const parsed = parseInput(alertBodySchema, { ...minimal, source: `n8n${bidi}`, title: `\u202Egnp.exe ${family}`, detail: `a${bidi}b` });
    expect(parsed).toMatchObject({ source: "n8n", title: `gnp.exe ${family}`, detail: "ab" });
  });

  it("stores a URL as the parser writes it and refuses one with credentials", () => {
    expect(parseInput(alertBodySchema, { ...minimal, url: "HTTPS://N8N.Example.com:443/a b/../exec?x=1" }).url).toBe("https://n8n.example.com/exec?x=1");
    for (const url of ["https://user:secret@n8n.example.com/x", "https://user@n8n.example.com/x", "http://:secret@n8n.example.com/x"]) {
      expect(refusal({ ...minimal, url })).toEqual({ url: "invalid_url" });
    }
    // The limit applies to the stored form: 1,000 spaces become 3,000 characters of percent-encoding.
    expect(refusal({ ...minimal, url: `https://n8n.example.com/?q=${"a b".repeat(400)}` })).toEqual({ url: "too_long" });
  });

  it("counts the limits in characters: source 100, title 200, detail 4000, url 2000", () => {
    expect(refusal({ ...minimal, source: "ñ".repeat(100), title: "ñ".repeat(200), detail: "ñ".repeat(4000), url: urlOf(2000) })).toBeNull();
    expect(refusal({ ...minimal, source: "s".repeat(101) })).toEqual({ source: "too_long" });
    expect(refusal({ ...minimal, title: "t".repeat(201) })).toEqual({ title: "too_long" });
    expect(refusal({ ...minimal, detail: "d".repeat(4001) })).toEqual({ detail: "too_long" });
    expect(refusal({ ...minimal, url: urlOf(2001) })).toEqual({ url: "too_long" });
  });

  it("takes an alert whose time is outside 1970 to 2999 in UTC, without that time", () => {
    for (const value of ["0001-01-01T00:00:00Z", "0001-01-01T00:00:00+01:00", "0000-01-01T00:00:00Z", "9999-12-31T23:59:59-05:00", "1970-01-01T00:30:00+01:00", "2999-12-31T23:30:00-01:00"]) {
      expect(at(value)).toBeNull();
    }
    expect(at("1969-12-31T23:30:00-01:00")).toEqual(new Date("1970-01-01T00:30:00Z"));
    expect(at("3000-01-01T00:30:00+01:00")).toEqual(new Date("2999-12-31T23:30:00Z"));
  });

  it("refuses a missing or unknown field, a wrong type, a URL that is not http(s), a date without zone and a malformed bot", () => {
    // Absent or empty is `required`; present with another type, `null` included, `invalid`.
    expect(refusal({})).toEqual({ level: "required", source: "required", title: "required" });
    expect(refusal({ ...minimal, level: "fatal" })).toEqual({ level: "invalid" });
    expect(refusal({ ...minimal, source: "" })).toEqual({ source: "required" });
    expect(refusal({ ...minimal, title: 42 })).toEqual({ title: "invalid" });
    expect(refusal({ level: null, source: null, title: null })).toEqual({ level: "invalid", source: "invalid", title: "invalid" });
    expect(refusal({ ...minimal, extra: "x" })).toEqual({ input: "invalid" });
    for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://example.com/x", "/relative", "https://"]) {
      expect(refusal({ ...minimal, url })).toEqual({ url: "invalid_url" });
    }
    expect(refusal({ ...minimal, at: "2026-12-13T10:15:00" })).toEqual({ at: "invalid" });
    expect(refusal({ ...minimal, at: "yesterday" })).toEqual({ at: "invalid" });
    expect(refusal({ ...minimal, botId: "bot-1" })).toEqual({ botId: "invalid" });
    for (const body of [undefined, null, [], "text"]) expect(refusal(body)).toEqual({ input: "invalid" });
  });
});