import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { repoRoot } from "../guardians/project";

// Money is exact decimal text. Any of these in the money module or the billing core is a way for an
// amount to pass through a binary float (or to be rounded by it), so they are banned there. Each is
// matched as a whole token: `asNumber(` or `myparseInt` are not `Number(` or `parseInt`.
const ROOTS = ["src/platform/money", "src/cores/billing"];
const FORBIDDEN: Array<{ name: string; pattern: RegExp }> = [
  { name: "Number(", pattern: /(?<![\w$])Number\(/ },
  { name: "Number.parse", pattern: /(?<![\w$])Number\.parse/ },
  { name: "parseFloat", pattern: /(?<![\w$])parseFloat(?![\w$])/ },
  { name: "parseInt", pattern: /(?<![\w$])parseInt(?![\w$])/ },
  { name: ".toFixed(", pattern: /\.toFixed\(/ },
  { name: ".toPrecision(", pattern: /\.toPrecision\(/ },
  { name: "Math.round(", pattern: /(?<![\w$])Math\.round\(/ },
  { name: "Math.floor(", pattern: /(?<![\w$])Math\.floor\(/ },
  { name: "Math.ceil(", pattern: /(?<![\w$])Math\.ceil\(/ },
  { name: "Math.trunc(", pattern: /(?<![\w$])Math\.trunc\(/ },
  { name: 'mode: "number"', pattern: /mode:\s*"number"/ },
];

/** The first forbidden token of a line, if any. Exported to be tested on its own. */
export function forbiddenIn(line: string): string | undefined {
  return FORBIDDEN.find(({ pattern }) => pattern.test(line))?.name;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function exists(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

describe("money literals", () => {
  it("scans the money module, which must exist", () => {
    expect(exists(join(repoRoot, "src/platform/money"))).toBe(true);
    expect(sourceFiles(join(repoRoot, "src/platform/money")).length).toBeGreaterThan(0);
  });

  it("finds no float conversion or float rounding in money code", () => {
    const found: string[] = [];
    for (const dir of ROOTS.map((r) => join(repoRoot, r)).filter(exists)) {
      for (const file of sourceFiles(dir)) {
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, index) => {
            const word = forbiddenIn(line);
            if (word) found.push(`${relative(repoRoot, file)}:${index + 1} uses ${word}`);
          });
      }
    }
    expect(found).toEqual([]);
  });

  it("matches whole tokens only", () => {
    expect(forbiddenIn("const n = Number(x);")).toBe("Number(");
    expect(forbiddenIn("(Number(x))")).toBe("Number(");
    expect(forbiddenIn("globalThis.Number(x)")).toBe("Number(");
    expect(forbiddenIn("const n = asNumber(x);")).toBeUndefined();
    expect(forbiddenIn("isNumber(x)")).toBeUndefined();
    expect(forbiddenIn("parseFloat(x)")).toBe("parseFloat");
    expect(forbiddenIn("myparseFloat(x)")).toBeUndefined();
    expect(forbiddenIn("x.parseFloatish")).toBeUndefined();
    expect(forbiddenIn("Math.round(x) // rounds")).toBe("Math.round(");
    expect(forbiddenIn("myMath.round(x)")).toBeUndefined();
    expect(forbiddenIn("x.toFixed(2)")).toBe(".toFixed(");
    expect(forbiddenIn('{ mode:  "number" }')).toBe('mode: "number"');
    expect(forbiddenIn('mode: "string"')).toBeUndefined();
  });
});
