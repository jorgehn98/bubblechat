import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor, InvalidCursorError } from "./cursor";

const isUuidLike = (id: string | number) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("cursor", () => {
  it.each([
    ["a numeric id", { at: "2026-12-08T10:15:30.123456Z", id: 42 }],
    ["a uuid id", { at: "2026-02-28T23:59:59.000000Z", id: "0190f3a0-6c1e-7d2a-8b3c-4d5e6f708192" }],
  ])("round-trips a position with %s", (_, position) => {
    const cursor = encodeCursor(position);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor)).toEqual(position);
  });

  it.each([
    ["not base64 json", "%%%"],
    ["an empty string", ""],
    ["json of the wrong shape", encode({ at: "2026-12-08T10:15:30.123456Z", id: 1 })],
    ["a negative id", encode(["2026-12-08T10:15:30.123456Z", -1, ""])],
    ["an id with spaces", encode(["2026-12-08T10:15:30.123456Z", "a b", ""])],
    ["a timestamp Postgres cannot parse", encode(["yesterday-ish", 1, ""])],
    ["a timestamp in another format", encode(["2026-12-08 10:15:30.123456+00", 1, ""])],
    ["a timestamp without microseconds", encode(["2026-12-08T10:15:30Z", 1, ""])],
    ["an impossible date", encode(["2026-02-30T10:15:30.123456Z", 1, ""])],
    ["an impossible hour", encode(["2026-12-08T25:15:30.123456Z", 1, ""])],
    ["a year Postgres has no timestamp for", encode(["0000-01-01T00:00:00.000000Z", 1, ""])],
    ["a position without its scope element", encode(["2026-12-08T10:15:30.123456Z", 1])],
  ])("rejects %s", (_, cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(InvalidCursorError);
  });

  it("rejects an id the key column cannot hold when the read checks it", () => {
    const at = "2026-12-08T10:15:30.123456Z";
    expect(() => decodeCursor(encodeCursor({ at, id: "abc" }), "", isUuidLike)).toThrow(InvalidCursorError);
    expect(() => decodeCursor(encodeCursor({ at, id: 7 }), "", isUuidLike)).toThrow(InvalidCursorError);
    const id = "0190f3a0-6c1e-7d2a-8b3c-4d5e6f708192";
    expect(decodeCursor(encodeCursor({ at, id }), "", isUuidLike)).toEqual({ at, id });
  });

  it("binds a cursor to the scope that issued it", () => {
    const position = { at: "2026-12-08T10:15:30.123456Z", id: 7 };
    const clientA = encodeCursor(position, "client-a");
    expect(decodeCursor(clientA, "client-a")).toEqual(position);
    // Another scope, or an unscoped read, treats it like a cursor that never existed.
    expect(() => decodeCursor(clientA, "client-b")).toThrow(InvalidCursorError);
    expect(() => decodeCursor(clientA)).toThrow(InvalidCursorError);
    expect(() => decodeCursor(encodeCursor(position), "client-a")).toThrow(InvalidCursorError);
  });
});