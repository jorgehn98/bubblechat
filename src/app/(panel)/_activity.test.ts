import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationsStoreError, type CountConversationsInput } from "@/cores/conversations";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { activityOf, conversationsLast30Days } from "./_activity";

const admin: Scope = { kind: "admin", userId: "u" };
const now = new Date("2026-12-09T09:41:07.123Z");

afterEach(() => vi.restoreAllMocks());

const failing = (error: Error) => conversationsLast30Days(admin, { by: "client" }, { now, count: () => Promise.reject(error) });

describe("conversationsLast30Days", () => {
  it("asks for the last 30 days from the instant itself, not from the start of its day", async () => {
    let asked: CountConversationsInput | undefined;
    const found = await conversationsLast30Days(admin, { by: "bot", ids: ["b1"] }, {
      now,
      count: async (_scope, input) => {
        asked = input;
        return { b1: 4 };
      },
    });
    expect(found).toEqual({ b1: 4 });
    expect(asked).toEqual({ by: "bot", ids: ["b1"], since: new Date("2026-11-09T09:41:07.123Z") });
  });

  it("is null when the store fails or the input is refused, and logs only the code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await failing(new ConversationsStoreError("57P01"))).toBeNull();
    expect(await failing(new InvalidInputError({ ids: "too_many" }))).toBeNull();
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      "Counting recent conversations failed: 57P01",
      expect.stringContaining("Counting recent conversations failed"),
    ]);
  });

  it("does not hide an error that is not the store's", async () => {
    await expect(failing(new TypeError("bug"))).rejects.toThrow("bug");
  });
});

describe("activityOf", () => {
  it("reads a group the count left out as 0, and a failed read as null", () => {
    expect(activityOf({ a: 3 }, "a")).toBe(3);
    expect(activityOf({ a: 3 }, "b")).toBe(0);
    expect(activityOf(null, "a")).toBeNull();
  });

  it("never takes an id for a property of the object", () => {
    expect(activityOf({}, "constructor")).toBe(0);
    expect(activityOf({}, "__proto__")).toBe(0);
  });
});