import { describe, expect, it } from "vitest";

import { MAX_OUTPUT_CHARS, wrapOutput } from "./tools";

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