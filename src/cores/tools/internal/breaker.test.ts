import { afterEach, describe, expect, it } from "vitest";

import { breaker } from "./breaker";

let now = 1_000_000;
breaker.now = () => now;

afterEach(() => {
  breaker.states.clear();
  now = 1_000_000;
});

const fail = (code = "network", id = "s1") => breaker.failure(id, code);

describe("breaker", () => {
  it("opens on the third network, timeout or DNS failure in a row, once, and stays open for 60 s", () => {
    expect([fail("network"), fail("timeout"), breaker.isOpen("s1")]).toEqual([false, false, false]);
    expect(fail("dns_failed")).toBe(true);
    expect(breaker.isOpen("s1")).toBe(true);
    // A failure while open is not a second opening.
    expect(fail("network")).toBe(false);
    now += 59_999;
    expect(breaker.isOpen("s1")).toBe(true);
    now += 1;
    expect(breaker.isOpen("s1")).toBe(false);
  });

  it("closes with the count at 0: three more failures are needed", () => {
    fail(); fail(); fail();
    now += 60_000;
    expect(breaker.isOpen("s1")).toBe(false);
    expect([fail(), fail(), breaker.isOpen("s1")]).toEqual([false, false, false]);
    expect(fail()).toBe(true);
  });

  it("is reset by a success", () => {
    fail(); fail();
    breaker.success("s1");
    expect([fail(), fail(), breaker.isOpen("s1")]).toEqual([false, false, false]);
  });

  it("does not count a failure of another kind, and keeps each server apart", () => {
    expect([fail("http_500"), fail("mcp_error"), fail("mcp_protocol"), fail("response_too_large"), fail("http_503")]).toEqual([false, false, false, false, false]);
    fail("network", "s2"); fail("network", "s2");
    expect(breaker.isOpen("s2")).toBe(false);
    expect(fail("network", "s2")).toBe(true);
    expect(breaker.isOpen("s1")).toBe(false);
  });
});