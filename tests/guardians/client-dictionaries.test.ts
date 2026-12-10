import { describe, expect, it } from "vitest";

import { fixture, importGraph, isScript, loadProject, programTimeoutMs, repoRoot, sourceFile, type Project } from "./project";

/** Modules that hold both whole dictionaries, or import them. */
const dictionaries = new Set(["src/platform/i18n/index.ts", "src/platform/i18n/es.ts", "src/platform/i18n/en.ts"]);

function hasDirective(project: Project, file: string, directive: "use client" | "use server"): boolean {
  const [first] = sourceFile(project, file).statements;
  // The statement as written, without its quotes and semicolon.
  return first?.getText().replace(/^['"]|['"];?$/g, "") === directive;
}

/** For each `"use client"` module that ships the dictionaries to the browser, the shortest chain of value imports that does it. */
function chainsToDictionaries(project: Project): string[] {
  const imports = new Map<string, string[]>();
  for (const { from, to, typeOnly } of importGraph(project).edges) {
    if (!typeOnly && to !== undefined && isScript(to)) imports.set(from, [...(imports.get(from) ?? []), to]);
  }

  return project.files
    .filter((file) => file.startsWith("src/") && isScript(file) && hasDirective(project, file, "use client"))
    .flatMap((root) => {
      const queue = [[root]];
      const seen = new Set([root]);
      for (const chain of queue) {
        for (const next of imports.get(chain.at(-1) as string) ?? []) {
          if (dictionaries.has(next)) return [[...chain, next].join(" -> ")];
          // The client gets a reference to a server action, never its module.
          if (seen.has(next) || hasDirective(project, next, "use server")) continue;
          seen.add(next);
          queue.push([...chain, next]);
        }
      }
      return [];
    });
}

describe("client JavaScript and the dictionaries", { timeout: programTimeoutMs }, () => {
  it("never reaches them: each page gets only its language's texts, through server props", () => {
    expect(chainsToDictionaries(loadProject(repoRoot))).toEqual([]);
  });

  it("names the chain of every client module of the fixture that reaches them, and no other", () => {
    expect(chainsToDictionaries(fixture("client-dictionaries")).toSorted()).toEqual([
      "src/app/direct.tsx -> src/platform/i18n/index.ts",
      "src/app/lazy.tsx -> src/platform/i18n/es.ts",
      "src/app/through-helper.tsx -> src/ui/helper.ts -> src/ui/barrel.ts -> src/platform/i18n/en.ts",
    ]);
  });
});
