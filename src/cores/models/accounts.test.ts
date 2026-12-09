import { describe, expect, it } from "vitest";

import { slugCandidate, workspaceSlugBase } from "./internal/accounts";

const SLUG = /^bc-[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("workspaceSlugBase", () => {
  it.each([
    ["Acme Bikes", "bc-acme-bikes"],
    ["  Ñandú & Café — Müller  ", "bc-nandu-cafe-muller"],
    ["ACME___2026!!", "bc-acme-2026"],
    ["Ｆｕｌｌｗｉｄｔｈ", "bc-fullwidth"],
  ])("turns %j into %j", (name, expected) => {
    expect(workspaceSlugBase(name, "cli_1")).toBe(expected);
  });

  it("falls back to the start of the client id when the name has nothing usable", () => {
    expect(workspaceSlugBase("日本語 ✨", "Cli_A1B2-C3D4-E5F6")).toBe("bc-clia1b2c");
    expect(workspaceSlugBase("---", "!!!")).toBe("bc-client");
  });

  it("stays within 50 characters without a trailing dash", () => {
    for (const name of ["a".repeat(200), `${"ab ".repeat(40)}`, `${"x".repeat(46)}-yy zz`]) {
      const slug = workspaceSlugBase(name, "cli_1");
      expect(slug.length).toBeLessThanOrEqual(50);
      expect(slug).toMatch(SLUG);
    }
  });
});

describe("slugCandidate", () => {
  it("is the base first, then numbered from 2, within 50 characters", () => {
    expect(slugCandidate("bc-acme", 1)).toBe("bc-acme");
    expect(slugCandidate("bc-acme", 2)).toBe("bc-acme-2");
    const long = workspaceSlugBase("a".repeat(200), "cli_1");
    for (const n of [2, 9, 10, 20]) {
      const slug = slugCandidate(long, n);
      expect(slug.length).toBeLessThanOrEqual(50);
      expect(slug.endsWith(`-${n}`)).toBe(true);
      expect(slug).toMatch(SLUG);
    }
  });
});
