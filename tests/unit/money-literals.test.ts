import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Money is exact decimal text. Any of these in the money module or the billing core is a way for an
// amount to pass through a binary float (or to be rounded by it), so they are banned there.
const ROOTS = ["src/platform/money", "src/cores/billing"];
const FORBIDDEN = [
  "Number(",
  "Number.parse",
  "parseFloat",
  "parseInt",
  ".toFixed(",
  ".toPrecision(",
  "Math.round(",
  "Math.floor(",
  "Math.ceil(",
  "Math.trunc(",
  'mode: "number"',
];

const root = process.cwd();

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
    expect(exists(join(root, "src/platform/money"))).toBe(true);
    expect(sourceFiles(join(root, "src/platform/money")).length).toBeGreaterThan(0);
  });

  it("finds no float conversion or float rounding in money code", () => {
    const found: string[] = [];
    for (const dir of ROOTS.map((r) => join(root, r)).filter(exists)) {
      for (const file of sourceFiles(dir)) {
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, index) => {
            for (const word of FORBIDDEN) {
              if (line.includes(word)) found.push(`${relative(root, file)}:${index + 1} uses ${word}`);
            }
          });
      }
    }
    expect(found).toEqual([]);
  });
});
