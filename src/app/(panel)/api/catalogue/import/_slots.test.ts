import { describe, expect, it } from "vitest";

import { createSlots } from "./_slots";

describe("createSlots", () => {
  it("gives out at most `max` places and frees one when it is released", () => {
    const slots = createSlots(2);
    const first = slots.tryAcquire();
    const second = slots.tryAcquire();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(slots.tryAcquire()).toBeNull();
    first?.();
    const third = slots.tryAcquire();
    expect(third).not.toBeNull();
    expect(slots.tryAcquire()).toBeNull();
    second?.();
    third?.();
    expect(slots.tryAcquire()).not.toBeNull();
  });

  it("ignores a release called twice: it cannot free another upload's place", () => {
    const slots = createSlots(1);
    const release = slots.tryAcquire();
    release?.();
    release?.();
    expect(slots.tryAcquire()).not.toBeNull();
    expect(slots.tryAcquire()).toBeNull();
  });
});
