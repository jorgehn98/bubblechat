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

  it("counts the limits in characters: source 100, title 200, detail 4000, url 2000", () => {
    expect(refusal({ ...minimal, source: "ñ".repeat(100), title: "ñ".repeat(200), detail: "ñ".repeat(4000), url: urlOf(2000) })).toBeNull();
    expect(refusal({ ...minimal, source: "s".repeat(101) })).toEqual({ source: "too_long" });
    expect(refusal({ ...minimal, title: "t".repeat(201) })).toEqual({ title: "too_long" });
    expect(refusal({ ...minimal, detail: "d".repeat(4001) })).toEqual({ detail: "too_long" });
    expect(refusal({ ...minimal, url: urlOf(2001) })).toEqual({ url: "too_long" });
  });

  it("refuses a missing or unknown field, a wrong type, a URL that is not http(s), a date without zone and a malformed bot", () => {
    expect(refusal({ source: "n8n", title: "x" })).toEqual({ level: "invalid" });
    expect(refusal({ ...minimal, level: "fatal" })).toEqual({ level: "invalid" });
    expect(refusal({ ...minimal, source: "" })).toEqual({ source: "required" });
    expect(refusal({ ...minimal, title: 42 })).toEqual({ title: "invalid" });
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