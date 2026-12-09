// The panel-auth guardian lets the gallery's stand-in actions through without an authorization check, on
// the reason that they throw in production. This keeps that reason true: each one must open with the throw.
import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

import { panelAuthExceptions } from "./checks";
import { repoRoot } from "./project";

const standIns = [
  { file: "src/app/dev/ui/_actions.ts", name: "noop" },
  { file: "src/app/dev/ui/templates/tools/_actions.ts", name: "keepState" },
];

/** The text of the first statement of an exported function. */
function firstStatement(file: string, name: string): ts.Statement | undefined {
  const source = ts.createSourceFile(file, readFileSync(path.join(repoRoot, file), "utf8"), ts.ScriptTarget.Latest, true);
  const fn = source.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  return fn?.body?.statements[0];
}

describe("the gallery's stand-in actions", () => {
  it.each(standIns)("$name is excepted from the panel-auth check", ({ file, name }) => {
    expect(Object.keys(panelAuthExceptions)).toContain(`${file}#${name}`);
  });

  it.each(standIns)("$name starts by throwing in production, before it does anything", ({ file, name }) => {
    const first = firstStatement(file, name);
    expect(first !== undefined && ts.isIfStatement(first)).toBe(true);
    const guard = first as ts.IfStatement;
    expect(guard.expression.getText()).toBe('process.env.NODE_ENV === "production"');
    // `throw ...;` directly, or a block that is only that.
    const then = ts.isBlock(guard.thenStatement) ? guard.thenStatement.statements[0] : guard.thenStatement;
    expect(then !== undefined && ts.isThrowStatement(then)).toBe(true);
  });
});
