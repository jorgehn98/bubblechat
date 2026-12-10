import { describe, expect, it } from "vitest";

import { MAX_OUTPUT_CHARS, timeoutOf, wrapOutput } from "./tools";

const size = (value: unknown) => JSON.stringify(value).length;

describe("wrapOutput", () => {
  it("marks every result as untrusted and leaves one that fits as it is", () => {
    expect(wrapOutput("search", { rows: [1, 2] })).toEqual({ source: "search", untrusted: true, data: { rows: [1, 2] } });
  });

  it("keeps a result of exactly 8000 characters whole and truncates one that is a character longer", () => {
    const overhead = size({ source: "search", untrusted: true, data: "" });
    const exact = "a".repeat(MAX_OUTPUT_CHARS - overhead);
    expect(wrapOutput("search", exact)).toEqual({ source: "search", untrusted: true, data: exact });

    const wrapped = wrapOutput("search", `${exact}a`);
    expect(wrapped).toMatchObject({ source: "search", untrusted: true, truncated: true });
    expect(size(wrapped)).toBeLessThanOrEqual(MAX_OUTPUT_CHARS);
  });

  it("truncates to the room the turn has left when that is under 8000", () => {
    const wrapped = wrapOutput("search", "a".repeat(5000), 1000);
    expect(wrapped).toMatchObject({ truncated: true });
    expect(size(wrapped)).toBeLessThanOrEqual(1000);
  });

  it("fits the limit even when the cut JSON is mostly characters that escape twice, and never splits a surrogate pair", () => {
    for (const data of ['"'.repeat(20_000), "\\".repeat(20_000), "😀".repeat(10_000)]) {
      const wrapped = wrapOutput("search", data) as { data: string };
      expect(size(wrapped)).toBeLessThanOrEqual(MAX_OUTPUT_CHARS);
      expect(wrapped.data.isWellFormed()).toBe(true);
    }
  });
});

describe("timeoutOf", () => {
  it("gives a tool with its own time that time plus 1 s of grace, cut to 20 s first", () => {
    expect(timeoutOf({ timeoutMs: 5000 }, 10_000)).toBe(6000);
    expect(timeoutOf({ timeoutMs: 30_000 }, 10_000)).toBe(21_000);
  });

  it("gives a tool with no time of its own, or with one that is not a usable number, the turn's default", () => {
    expect(timeoutOf({}, 10_000)).toBe(10_000);
    for (const timeoutMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(timeoutOf({ timeoutMs }, 10_000)).toBe(10_000);
  });
});
