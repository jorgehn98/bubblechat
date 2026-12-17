import { describe, expect, it } from "vitest";

import { createFixedWindowLimiter } from "./rate-limit";

describe("the fixed-window limiter", () => {
  it("lets max requests a window through, then says when to retry; only the first refusal is first", () => {
    const limiter = createFixedWindowLimiter({ max: 3, windowMs: 10_000, maxKeys: 10 });
    const start = 1_000_000;
    for (let i = 0; i < 3; i++) expect(limiter.take("key-a", start + i)).toBeNull();
    expect(limiter.take("key-a", start + 4_000)).toEqual({ retryAfterSeconds: 6, first: true });
    expect(limiter.take("key-a", start + 9_500)).toEqual({ retryAfterSeconds: 1, first: false });
    // Another key has its own count.
    expect(limiter.take("key-b", start + 4_000)).toBeNull();
    // A new window starts clean, and its first refusal is first again.
    for (let i = 0; i < 3; i++) expect(limiter.take("key-a", start + 10_000 + i)).toBeNull();
    expect(limiter.take("key-a", start + 10_500)).toMatchObject({ first: true });
  });

  it("gives up the oldest key when full instead of refusing a new one", () => {
    const limiter = createFixedWindowLimiter({ max: 2, windowMs: 10_000, maxKeys: 2 });
    limiter.take("old", 0);
    limiter.take("old", 1);
    expect(limiter.take("old", 2)).not.toBeNull();
    expect(limiter.take("second", 3)).toBeNull();
    expect(limiter.take("third", 4)).toBeNull();
    expect(limiter.size).toBe(2);
    // "old" was dropped to make room, so it starts a new window.
    expect(limiter.take("old", 5)).toBeNull();
  });
});
