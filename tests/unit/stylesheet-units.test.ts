import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { repoRoot } from "../guardians/project";

// DESIGN.md §6: no stylesheet writes `ch`, `em` or `rem` by hand; those lengths are tokens.
const ROOTS = ["src", "widget"];
const TOKENS = "src/styles/tokens.css";

// The literals DESIGN.md §6 names, one line per occurrence: a new one fails even if it repeats a value, and so does
// a line left behind once its stylesheet moves to a token. This list only shrinks.
const EXCEPTIONS = [
  // Not a width: stays.
  "src/styles/base.css: 0.2em",
  // Pending from their owners: each becomes a token when its stylesheet is next touched.
  "src/ui/templates/bot/retention.module.css: 12ch",
  "src/ui/templates/privacy/privacy.module.css: 40ch",
  "src/ui/templates/tools/tools.module.css: 12ch",
  "src/ui/templates/tools/tools.module.css: 16ch",
  "src/ui/templates/tools/tools.module.css: 48ch",
  "src/ui/templates/tools/tools.module.css: 48ch",
];

/** The literal `ch`, `em` and `rem` lengths of a stylesheet, comments aside; token names such as `--x-2em` are not lengths. */
function literalUnits(css: string): string[] {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ").match(/(?<![\w.#-])-?(?:\d*\.)?\d+(?:ch|em|rem)(?![\w-])/gi) ?? [];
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

  it("finds no hand-written ch, em or rem outside the tokens and the exceptions of DESIGN.md §6", () => {
    const found = files
      .filter((file) => file !== TOKENS)
      .flatMap((file) => literalUnits(readFileSync(join(repoRoot, file), "utf8")).map((value) => `${file}: ${value}`));
    expect(found.toSorted()).toEqual(EXCEPTIONS.toSorted());
  });

  it.each<[string, string[]]>([
    [".a { max-width: 12ch; }", ["12ch"]],
    [".a { margin: -0.5em 0 0 .25rem; }", ["-0.5em", ".25rem"]],
    [".a { width: calc(100% - 2REM); }", ["2REM"]],
    ["@media (min-width: 40em) { .a { gap: 1rem } }", ["40em", "1rem"]],
    [".a { max-width: var(--bc-measure-12ch); padding: var(--bc-space-2); }", []],
    [".a { /* was 12ch */ width: 4px; height: 2vh; }", []],
  ])("reads %j as %j", (css, expected) => {
    expect(literalUnits(css)).toEqual(expected);
  });
});
