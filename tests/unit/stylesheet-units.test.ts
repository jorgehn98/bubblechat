import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { repoRoot } from "../guardians/project";

// DESIGN.md §6: no stylesheet writes `ch`, `em` or `rem` by hand; those lengths are tokens.
const ROOTS = ["src", "widget"];
const TOKENS = "src/styles/tokens.css";

// The only literal DESIGN.md §6 allows, by file and property: it is not a width. A second one fails.
const EXCEPTIONS = ["src/styles/base.css: text-underline-offset: 0.2em"];

/**
 * The literal `ch`, `em` and `rem` lengths of a stylesheet as `property: length`, comments aside; token names such
 * as `--x-2em` are not lengths.
 */
function literalUnits(css: string): string[] {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split(/[;{}]/)
    .flatMap((declaration) => {
      const property = declaration.split(":")[0]!.trim();
      const lengths = declaration.match(/(?<![\w.#-])-?(?:\d*\.)?\d+(?:ch|em|rem)(?![\w-])/gi) ?? [];
      return lengths.map((length) => `${property}: ${length}`);
    });
}

function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return stylesheets(path);
    return entry.name.endsWith(".css") ? [relative(repoRoot, path).split(sep).join("/")] : [];
  });
}

describe("stylesheet units", () => {
  const files = ROOTS.flatMap((root) => stylesheets(join(repoRoot, root)));

  it("scans the panel's and the widget's stylesheets", () => {
    expect(files).toContain(TOKENS);
    expect(files).toContain("src/styles/base.css");
    expect(files).toContain("widget/src/styles/widget.css");
  });

  it("finds no hand-written ch, em or rem outside the tokens and the exception of DESIGN.md §6", () => {
    const found = files
      .filter((file) => file !== TOKENS)
      .flatMap((file) => literalUnits(readFileSync(join(repoRoot, file), "utf8")).map((value) => `${file}: ${value}`));
    expect(found.toSorted()).toEqual(EXCEPTIONS.toSorted());
  });

  it.each<[string, string[]]>([
    [".a { max-width: 12ch; }", ["max-width: 12ch"]],
    [".a { margin: -0.5em 0 0 .25rem; }", ["margin: -0.5em", "margin: .25rem"]],
    [".a { width: calc(100% - 2REM); }", ["width: 2REM"]],
    ["@media (min-width: 40em) { .a { gap: 1rem } }", ["@media (min-width: 40em", "gap: 1rem"]],
    // The value of the exception under another property is not excused.
    ["a:hover { width: 0.2em }", ["width: 0.2em"]],
    [".a { max-width: var(--bc-measure-12ch); padding: var(--bc-space-2); }", []],
    [".a { /* was 12ch */ width: 4px; height: 2vh; }", []],
  ])("reads %j as %j", (css, expected) => {
    expect(literalUnits(css)).toEqual(expected);
  });
});
