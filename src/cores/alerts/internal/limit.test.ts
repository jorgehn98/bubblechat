import { describe, expect, it } from "vitest";

import { createAlertLimiter } from "./limit";

describe("the alerts limit of a key", () => {
  it("lets 120 alerts a minute through, then says when to retry; only the first refusal of a window is first", () => {
    const limiter = createAlertLimiter();
    const start = 1_000_000;
    for (let i = 0; i < 120; i++) expect(limiter.take("key-a", start + i)).toBeNull();
    expect(limiter.take("key-a", start + 30_000)).toEqual({ retryAfterSeconds: 30, first: true });
    expect(limiter.take("key-a", start + 59_500)).toEqual({ retryAfterSeconds: 1, first: false });
    // Another key has its own count.
    expect(limiter.take("key-b", start + 30_000)).toBeNull();
    // A new window starts clean, and its first refusal is first again.
    for (let i = 0; i < 120; i++) expect(limiter.take("key-a", start + 60_000 + i)).toBeNull();
    expect(limiter.take("key-a", start + 60_200)).toMatchObject({ first: true });
  });

  it("gives up the oldest key when full instead of refusing a new one", () => {
    const limiter = createAlertLimiter({ maxKeys: 2 });
    for (let i = 0; i < 120; i++) limiter.take("old", 0);
    expect(limiter.take("old", 1)).not.toBeNull();
    expect(limiter.take("second", 2)).toBeNull();
    expect(limiter.take("third", 3)).toBeNull();
    expect(limiter.size).toBe(2);
    // "old" was dropped to make room, so it starts a new window.
    expect(limiter.take("old", 4)).toBeNull();
  });
});