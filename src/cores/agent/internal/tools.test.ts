import { describe, expect, it } from "vitest";

import { timeoutOf, wrapOutput } from "./tools";

describe("wrapOutput", () => {
  it("marks every result as untrusted and gives it to the model whole, however long (AGT-D8)", () => {
    expect(wrapOutput("search", { rows: [1, 2] })).toEqual({ source: "search", untrusted: true, data: { rows: [1, 2] } });
    const long = "a".repeat(500_000);
    expect(wrapOutput("search", long)).toEqual({ source: "search", untrusted: true, data: long });
  });
});

describe("timeoutOf", () => {
  it("waits for no tool when the bot sets no timeout", () => {
    expect(timeoutOf({}, undefined)).toBeUndefined();
    expect(timeoutOf({ external: true }, undefined)).toBeUndefined();
  });

  it("gives a built-in tool the bot's timeout and an external one 1 s more, so the core that runs the call times out first", () => {
    expect(timeoutOf({}, 5000)).toBe(5000);
    expect(timeoutOf({ external: true }, 5000)).toBe(6000);
  });
});
