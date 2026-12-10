import { afterEach, describe, expect, it, vi } from "vitest";

const DRAIN = Symbol.for("bubblechat.drain");
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[DRAIN];
  vi.resetModules();
});

describe("the drain signal", () => {
  it("is open until a stop ends its drain, then aborts what is combined with it", async () => {
    const { drainSignal, endDrain } = await import("./drain");
    const visitor = new AbortController();
    const turn = AbortSignal.any([visitor.signal, drainSignal()]);
    expect(turn.aborted).toBe(false);

    endDrain();

    expect(drainSignal().aborted).toBe(true);
    expect(turn.aborted).toBe(true);
    expect(visitor.signal.aborted).toBe(false);
  });

  it("is the same signal in every copy of the module, as the server's bundles each load one", async () => {
    const first = await import("./drain");
    vi.resetModules();
    const second = await import("./drain");
    expect(second.drainSignal).not.toBe(first.drainSignal);

    second.endDrain();

    expect(first.drainSignal().aborted).toBe(true);
  });
});
