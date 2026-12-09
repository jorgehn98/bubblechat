import { describe, expect, it } from "vitest";

import { addDays, daysBefore, daysInMonth, daysOfMonth, forecastWindow, isDay, isMonth, lastDayOfMonth, monthOf, previousMonth, previousWeekday, remainingDays } from "./periods";

describe("periods", () => {
  it("accepts only real calendar days", () => {
    expect(["2026-12-09", "2028-02-29", "2000-02-29"].every(isDay)).toBe(true);
    for (const bad of ["2026-02-30", "2026-02-29", "2100-02-29", "2026-1-5", "2026-12-09T00:00:00Z", " 2026-12-09", "", null, 20261209]) {
      expect(isDay(bad)).toBe(false);
    }
    expect(isMonth("2026-12-01")).toBe(true);
    expect(isMonth("2026-12-02")).toBe(false);
  });

  it("gives the month of a day and the days it has: 28, 29, 30 and 31", () => {
    expect(monthOf("2026-12-09")).toBe("2026-12-01");
    expect(daysInMonth("2026-02-10")).toBe(28);
    expect(daysInMonth("2028-02-10")).toBe(29);
    expect(daysInMonth("2100-02-10")).toBe(28); // a century that is not a leap year
    expect(daysInMonth("2000-02-10")).toBe(29);
    expect(daysInMonth("2026-04-30")).toBe(30);
    expect(daysInMonth("2026-12-01")).toBe(31);
    expect(lastDayOfMonth("2028-02-10")).toBe("2028-02-29");
  });

  it("lists the days of a month in order", () => {
    const days = daysOfMonth("2026-02-17");
    expect(days).toHaveLength(28);
    expect(days[0]).toBe("2026-02-01");
    expect(days.at(-1)).toBe("2026-02-28");
  });

  it("walks across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(previousMonth("2026-01-15")).toBe("2025-12-01");
    expect(previousMonth("2026-03-31")).toBe("2026-02-01");
  });

  it("takes the 14 complete days before a day, across months", () => {
    const window = forecastWindow("2026-12-09");
    expect(window).toHaveLength(14);
    expect(window[0]).toBe("2026-11-25");
    expect(window.at(-1)).toBe("2026-12-08");
    // Day 1: all of the window is in the previous month, and today is not in it.
    expect(daysBefore("2026-12-01", 14)).toEqual(daysOfMonth("2026-11-01").slice(16));
    expect(daysBefore("2026-03-01", 3)).toEqual(["2026-02-26", "2026-02-27", "2026-02-28"]);
  });

  it("finds the previous weekday: the day the ECB should have published", () => {
    // 2026-12-07 is a Monday.
    expect(previousWeekday("2026-12-09")).toBe("2026-12-08");
    expect(previousWeekday("2026-12-07")).toBe("2026-12-04");
    expect(previousWeekday("2026-12-06")).toBe("2026-12-04");
    expect(previousWeekday("2026-12-05")).toBe("2026-12-04");
    expect(previousWeekday("2026-01-01")).toBe("2025-12-31");
  });

  it("lists the days of the month after a day", () => {
    expect(remainingDays("2026-12-29")).toEqual(["2026-12-30", "2026-12-31"]);
    expect(remainingDays("2026-12-31")).toEqual([]);
    expect(remainingDays("2026-02-01")).toHaveLength(27);
  });

  it("rejects an invalid day", () => {
    expect(() => monthOf("2026-02-30")).toThrow(RangeError);
  });
});

describe("the year 0", () => {
  it("is neither a day nor a month: Postgres has no such year", () => {
    expect(isDay("0000-01-01")).toBe(false);
    expect(isMonth("0000-01-01")).toBe(false);
    expect(isDay("0001-01-01")).toBe(true);
  });
});
