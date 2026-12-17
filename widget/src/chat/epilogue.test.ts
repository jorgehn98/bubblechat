import { describe, expect, it } from "vitest";
import { replyEpilogue, replyText } from "./epilogue";

describe("reply body and epilogue", () => {
  it("shows a body without a separator whole, with no epilogue", () => {
    expect(replyText("Sí, a toda España.")).toBe("Sí, a toda España.");
    expect(replyEpilogue("Sí, a toda España.")).toEqual({});
  });

  it("shows only what comes before the separator, also while the epilogue is still arriving", () => {
    expect(replyText('Hecho.\u001e{"contact":"created"}')).toBe("Hecho.");
    expect(replyText('Hecho.\u001e{"cont')).toBe("Hecho.");
    expect(replyText("Hecho.\u001e")).toBe("Hecho.");
    expect(replyText('\u001e{"contact":"created"}')).toBe("");
  });

  it("reads a contact created", () => {
    expect(replyEpilogue('Hecho.\u001e{"contact":"created"}')).toEqual({ contact: "created" });
  });

  it("ignores keys it does not know, next to a known one or alone", () => {
    expect(replyEpilogue('Hecho.\u001e{"contact":"created","ref":"m_1"}')).toEqual({ contact: "created" });
    expect(replyEpilogue('Hecho.\u001e{"ref":"m_1"}')).toEqual({});
    expect(replyEpilogue('Hecho.\u001e{"contact":"updated"}')).toEqual({});
  });

  it.each([
    ["cut short", '{"contact":"crea'],
    ["not JSON", "contact=created"],
    ["empty", ""],
    ["null", "null"],
    ["an array", '["contact"]'],
    ["a string", '"created"'],
  ])("takes an epilogue that is %s as none", (_, epilogue) => {
    expect(replyEpilogue(`Hecho.\u001e${epilogue}`)).toEqual({});
  });
});
