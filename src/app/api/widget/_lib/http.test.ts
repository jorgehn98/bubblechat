import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { missingClientIp } from "./http";

describe("missingClientIp", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 9, 10, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("answers a generic 500 every time but logs its code once a minute", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) {
      const response = missingClientIp(null);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
    }
    expect(logged.mock.calls).toEqual([["widget.client_ip_missing"]]);

    vi.advanceTimersByTime(60_000);
    missingClientIp(null);
    missingClientIp(null);
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
