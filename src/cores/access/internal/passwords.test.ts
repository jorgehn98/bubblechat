import { describe, expect, it } from "vitest";

import { generateTemporaryPassword } from "./passwords";

describe("generateTemporaryPassword", () => {
  it("draws 20 characters without look-alikes, different every time", () => {
    const passwords = Array.from({ length: 200 }, generateTemporaryPassword);
    for (const password of passwords) expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{20}$/);
    expect(new Set(passwords).size).toBe(passwords.length);
    // Every symbol of the alphabet shows up across 4000 draws (a bias towards a subset would not).
    expect(new Set(passwords.join("")).size).toBe(56);
  });
});