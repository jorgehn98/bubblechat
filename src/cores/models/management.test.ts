import { describe, expect, it } from "vitest";

import { safeLabel } from "./internal/management";

const KEY = "sk-or-v1-0123456789abcdefghijklmnopqrstuv";

describe("safeLabel", () => {
  it("keeps the obfuscated label OpenRouter returns", () => {
    expect(safeLabel("sk-or-v1-012...stuv", KEY)).toBe("sk-or-v1-012...stuv");
  });

  it.each([
    ["the whole key", KEY],
    ["the key inside text", `key: ${KEY}`],
    ["its first 16 characters", `${KEY.slice(0, 16)}...xyz`],
  ])("drops a label with %s", (_name, label) => {
    expect(safeLabel(label, KEY)).toBeNull();
  });

  it("drops what is not a short plain string", () => {
    for (const label of [undefined, 42, "x".repeat(201), "bad\u0007label"]) expect(safeLabel(label, KEY)).toBeNull();
  });
});
