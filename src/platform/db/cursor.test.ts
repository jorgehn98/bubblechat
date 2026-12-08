import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor, InvalidCursorError } from "./cursor";

describe("cursor", () => {
  it("round-trips a position with microsecond precision", () => {
    const position = { at: "2026-12-08 10:15:30.123456+00", id: 42 };
    const cursor = encodeCursor(position);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor)).toEqual(position);
  });

  it.each([
    ["not base64 json", "%%%"],
    ["json of the wrong shape", Buffer.from(JSON.stringify({ at: "x", id: 1 })).toString("base64url")],
    ["a negative id", Buffer.from(JSON.stringify(["2026-12-08", -1])).toString("base64url")],
    ["an empty string", ""],
  ])("rejects %s", (_, cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(InvalidCursorError);
  });
});