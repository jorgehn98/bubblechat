import { describe, expect, it } from "vitest";

import { reportedMinutes, timeSavedOf } from "./time-saved";

const read = (...values: string[]) => timeSavedOf({ readHeaders: { "x-bubblechat-time-saved": values } });

describe("the minutes a response says it saved", () => {
  it.each([
    ["0", 0],
    ["5", 5],
    ["480", 480],
  ])("reads %s", (value, minutes) => {
    expect(read(value)).toBe(minutes);
    expect(reportedMinutes(read(value))).toBe(minutes);
  });

  it("is absent when the header did not come, and there is nothing to store", () => {
    expect(read()).toBe("absent");
    expect(timeSavedOf({})).toBe("absent");
    expect(reportedMinutes("absent")).toBeNull();
  });

  it.each(["", "481", "1000", "-1", "+5", "2.5", "2,5", "1e2", "0x10", "abc", "5 min", "5, 5", "٥", "NaN"])("is invalid for %j, and there is nothing to store", (value) => {
    expect(read(value)).toBe("invalid");
    expect(reportedMinutes(read(value))).toBeNull();
  });

  it("is invalid when the header is repeated, even with the same value", () => {
    expect(read("5", "5")).toBe("invalid");
  });
});
