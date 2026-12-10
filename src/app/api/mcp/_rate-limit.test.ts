import { describe, expect, it } from "vitest";

import { takeRequest } from "./_rate-limit";

describe("takeRequest", () => {
  it("accepts 60 requests in a minute, refuses the next and accepts again once the window has passed", () => {
    const start = 1_000_000;
    const accepted = Array.from({ length: 60 }, () => takeRequest("a-token", start));
    expect(accepted.filter((wait) => wait !== null)).toEqual([]);
    expect(takeRequest("a-token", start)).toBe(60);
    expect(takeRequest("a-token", start + 59_001)).toBe(1);
    expect(takeRequest("a-token", start + 60_000)).toBeNull();
  });
});
