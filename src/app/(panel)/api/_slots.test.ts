import { describe, expect, it } from "vitest";

import { createSlots } from "./_slots";

describe("createSlots", () => {
  it("gives out at most `max` places and frees one when it is released", () => {
    const slots = createSlots(2);
    const first = slots.tryAcquire("a");
    const second = slots.tryAcquire("b");
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(slots.tryAcquire("c")).toBeNull();
    first?.();
    const third = slots.tryAcquire("c");
    expect(third).not.toBeNull();
    expect(slots.tryAcquire("d")).toBeNull();
    second?.();
    third?.();
    expect(slots.tryAcquire("d")).not.toBeNull();
  });

  it("gives one place per owner: a second try of the same user is refused, and frees with the first", () => {
    const slots = createSlots(2);
    const release = slots.tryAcquire("slow-user");
    expect(release).not.toBeNull();
    // The other place is free, and still the same user cannot take it.
    expect(slots.tryAcquire("slow-user")).toBeNull();
    expect(slots.tryAcquire("other-user")).not.toBeNull();
    release?.();
    expect(slots.tryAcquire("slow-user")).not.toBeNull();
  });

  it("ignores a release called twice: it cannot free another upload's place", () => {
    const slots = createSlots(1);
    const release = slots.tryAcquire("a");
    release?.();
    release?.();
    expect(slots.tryAcquire("b")).not.toBeNull();
    expect(slots.tryAcquire("c")).toBeNull();
  });

  it("does not let a late second release of an old place free the same user's new one", () => {
    const slots = createSlots(2);
    const old = slots.tryAcquire("a");
    old?.();
    const current = slots.tryAcquire("a");
    old?.();
    expect(slots.tryAcquire("a")).toBeNull();
    current?.();
    expect(slots.tryAcquire("a")).not.toBeNull();
  });
});
