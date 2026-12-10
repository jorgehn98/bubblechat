import { existsSync } from "node:fs";
import path from "node:path";

import ts from "@typescript/typescript6";

import {
  importGraph,
  matchesGlob,
  migrationFile,
  migrationName,
  ownerOf,
  ownersOf,
  sourceFile,
  ungovernedScript,
  type GuardianId,
  type ImportEdge,
  type Owner,
  type Project,
  type Violation,
} from "./project";

type CoreOwnerOf = Extract<Owner, { kind: "core" }>;

/** Static guardians of core.md §6: each takes a project root's map and files and returns every violation found. */

// ---------------------------------------------------------------- 1. imports

export function checkImports(project: Project): Violation[] {
  const graph = importGraph(project);
  const violations: Violation[] = [...graph.problems];
  for (const edge of graph.edges) {
    if (edge.to === undefined) continue;
    const from = ownerOf(project, edge.from);
    if (!from) continue; // the metatest reports files without exactly one owner
    const to = ownerOf(project, edge.to);
    const rule = to ? importRule(from, to, edge.to) : "unowned-target";
    if (rule) {
      violations.push({
        guardian: "imports",
        key: `${edge.from} -> ${edge.to} [${rule}]`,
        message: `${edge.from}:${edge.line} (${from.name}) imports ${edge.to} (${to?.name ?? "no owner"}): ${rule}`,
      });
    } else if (to?.kind === "core" && edge.to === to.publicSurface) {
      violations.push(...consumerViolations(edge, from, to));
    }
  }
  for (const { members, chain } of findCycles(graph.edges)) {
    // Keyed by the members of the strongly connected component, so a ratchet entry for one
    // cycle cannot silently cover new files that join it.
    violations.push({
      guardian: "imports",
      key: `cycle [${members.join(", ")}]`,
      message: `import cycle: ${chain.join(" -> ")}`,
    });
  }
  return unique(violations);
}

/**
 * Channels with consumers: only the listed owners import them, composition and crosscuts included. Same-owner and
 * type-only imports are free. Keys: `<file> -> <core>.<channel> [consumer]` per channel name taken, and
 * `<file> -> <surface> [opaque-consumer]` when the names cannot be told (namespace import, `export *`, a
 * non-destructured import() or require()) and the surface has a restricted channel the importer may not use.
 *
 * A consumer may not pass a restricted channel on, or anyone could import it from the consumer: a re-export
 * (`export { a } from`, `export { a }` of an imported name, `export * from`, `export * as m from`) is a violation
 * even from a consumer. Keys: `<file> -> <core>.<channel> [re-export]`, and `<file> -> <surface> [opaque-re-export]`
 * for `export *`, `export * as m` and `export { m }` of a namespace import, when the surface restricts anything.
 * An importer that is not a consumer already fails as above and is not reported twice.
 */
function consumerViolations(edge: ImportEdge, from: Owner, to: CoreOwnerOf): Violation[] {
  if (edge.typeOnly || from.name === to.name) return [];
  const barred = (channel: string) => !to.consumers[channel]?.includes(from.name);
  const restricted = Object.keys(to.consumers);
  if (edge.names === "opaque") {
    const barredChannels = restricted.filter(barred);
    if (barredChannels.length === 0) {
      if (!edge.reExport || restricted.length === 0) return [];
      return [
        {
          guardian: "imports",
          key: `${edge.from} -> ${edge.to} [opaque-re-export]`,
          message: `${edge.from}:${edge.line} (${from.name}) re-exports ${edge.to} without naming what it passes on, and ${to.name} restricts ${restricted.join(", ")} to their consumers: a consumer must not re-export a restricted channel`,
        },
      ];
    }
    return [
      {
        guardian: "imports",
        key: `${edge.from} -> ${edge.to} [opaque-consumer]`,
        message: `${edge.from}:${edge.line} (${from.name}) imports ${edge.to} without naming what it takes, and ${to.name} restricts ${barredChannels.join(", ")} to their consumers: name the channels you import`,
      },
    ];
  }
  return edge.names
    .filter((name) => restricted.includes(name))
    .map((name) =>
      barred(name)
        ? {
            guardian: "imports" as const,
            key: `${edge.from} -> ${to.name}.${name} [consumer]`,
            message: `${edge.from}:${edge.line} (${from.name}) imports ${to.name}.${name}, which only ${(to.consumers[name] ?? []).join(", ")} may import`,
          }
        : edge.reExport
          ? {
              guardian: "imports" as const,
              key: `${edge.from} -> ${to.name}.${name} [re-export]`,
              message: `${edge.from}:${edge.line} (${from.name}) re-exports ${to.name}.${name}: a consumer must not pass a restricted channel on, since any owner could then import it from here`,
            }
          : undefined,
    )
    .filter((violation) => violation !== undefined);
}

const throughSurface = (to: Owner, file: string) =>
  to.kind === "core" && file !== to.publicSurface ? "not-public-surface" : null;

/** Returns the broken rule for an import from one owner to another, or null when it is allowed. */
function importRule(from: Owner, to: Owner, file: string): string | null {
  if (from.name === to.name) return null;
  if (file.split("/").includes("internal")) return "internal";
  if (to.kind === "composition" && from.kind !== "composition") return "composition";
  switch (from.kind) {
    case "platform":
      return to.kind === "platform" ? null : "platform-boundary";
    case "core":
      if (to.kind === "platform") return null;
      if (to.kind !== "core") return "core-boundary";
      if (to.level === from.level) return "sibling";
      if (to.level > from.level) return "upward";
      return throughSurface(to, file);
    case "crosscut":
      if (to.kind === "platform") return null;
      return to.kind === "core" ? throughSurface(to, file) : "crosscut-boundary";
    case "composition":
      return throughSurface(to, file);
    case "presentation":
      return to.kind === "presentation" && from.mayImport.includes(to.name) ? null : "presentation-boundary";
  }
}

/** Each strongly connected component (sorted members) with one concrete cycle starting at its smallest file. */
function findCycles(edges: { from: string; to?: string }[]): { members: string[]; chain: string[] }[] {
  const next = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    if (to === undefined) continue;
    if (!next.has(from)) next.set(from, new Set());
    next.get(from)?.add(to);
  }
  // Tarjan's algorithm.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const connect = (node: string) => {
    index.set(node, index.size);
    low.set(node, index.get(node) as number);
    stack.push(node);
    onStack.add(node);
    for (const target of next.get(node) ?? []) {
      if (!index.has(target)) {
        connect(target);
        low.set(node, Math.min(low.get(node) as number, low.get(target) as number));
      } else if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node) as number, index.get(target) as number));
      }
    }
    if (low.get(node) === index.get(node)) {
      const component: string[] = [];
      let member: string | undefined;
      do {
        member = stack.pop() as string;
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      components.push(component);
    }
  };
  for (const node of [...next.keys()].toSorted()) if (!index.has(node)) connect(node);

  const cycles: { members: string[]; chain: string[] }[] = [];
  for (const component of components) {
    const members = new Set(component);
    const start = component.toSorted()[0] as string;
    if (component.length === 1 && !next.get(start)?.has(start)) continue;
    // Shortest path from start back to itself inside the component (breadth first).
    const parent = new Map<string, string>();
    const queue = [start];
    let closing: string | undefined;
    while (queue.length > 0 && closing === undefined) {
      const node = queue.shift() as string;
      for (const target of [...(next.get(node) ?? [])].toSorted()) {
        if (target === start) {
          closing = node;
          break;
        }
        if (members.has(target) && !parent.has(target)) {
          parent.set(target, node);
          queue.push(target);
        }
      }
    }
    const chain = [start];
    for (let node = closing; node !== undefined && node !== start; node = parent.get(node)) chain.splice(1, 0, node);
    cycles.push({ members: component.toSorted(), chain: [...chain, start] });
  }
  return cycles;
}

// ---------------------------------------------------------------- 2. tables and other schema objects

export type SchemaObjectKind = "table" | "enum" | "sequence" | "view";

/**
 * drizzle-orm/pg-core builders that create database objects, with the kind each
 * one declares when called directly. The others produce computed names or
 * objects in another Postgres schema, so the guardian cannot attribute them.
 */
const schemaBuilders = new Map<string, SchemaObjectKind | undefined>([
  ["pgTable", "table"],
  ["pgEnum", "enum"],
  ["pgSequence", "sequence"],
  ["pgView", "view"],
  ["pgMaterializedView", "view"],
  ["pgTableCreator", undefined],
  ["pgSchema", undefined],
]);
const pgCore = "drizzle-orm/pg-core";

export interface SchemaObject {
  kind: SchemaObjectKind;
  name: string;
  file: string;
  line: number;
}

interface SchemaScan {
  objects: SchemaObject[];
  /** Every builder reference the guardian cannot attribute: it fails closed instead of skipping them. */
  unsupported: Violation[];
}

const schemaScans = new WeakMap<Project, SchemaScan>();

/**
 * Tables, enums, sequences and views (they share Postgres' namespace) declared in
 * the project. The only supported form is a direct call of a pg-core builder with
 * a literal name in a schema.ts; any other reference to a builder, from any
 * governed script, is reported as unsupported. Test files are skipped: they may
 * declare throwaway tables, and drizzle-kit only generates migrations from schema.ts.
 */
export function schemaObjects(project: Project): SchemaScan {
  const cached = schemaScans.get(project);
  if (cached) return cached;
  const scan: SchemaScan = { objects: [], unsupported: [] };
  for (const file of project.files.filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))) {
    const source = sourceFile(project, file);
    if (!source.text.includes(pgCore)) continue; // any binding needs the specifier in the text
    const inSchema = path.posix.basename(file) === "schema.ts";
    const locals = new Map<string, string>();
    const namespaces = new Set<string>();
    let count = 0;
    const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const unsupported = (node: ts.Node, what: string) =>
      scan.unsupported.push({
        guardian: "tables",
        key: `${file}#${++count} [unsupported-table-declaration]`,
        message: `${file}:${lineOf(node)} ${what}; declare database objects only as a direct call with a literal name in a schema.ts`,
      });

    for (const statement of source.statements) {
      const from = (statement as { moduleSpecifier?: ts.Expression }).moduleSpecifier;
      if (!from || !ts.isStringLiteral(from) || from.text !== pgCore) continue;
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        if (!clause || clause.isTypeOnly) continue;
        if (clause.name) namespaces.add(clause.name.text);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            const imported = (element.propertyName ?? element.name).text;
            if (!element.isTypeOnly && schemaBuilders.has(imported)) locals.set(element.name.text, imported);
          }
        }
      } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        const clause = statement.exportClause;
        const reexported =
          !clause ||
          ts.isNamespaceExport(clause) ||
          clause.elements.some((e) => !e.isTypeOnly && schemaBuilders.has((e.propertyName ?? e.name).text));
        if (reexported) unsupported(statement, `re-exports builders of ${pgCore}`);
      }
    }

    const check = (reference: ts.Expression, builder: string) => {
      const call = reference.parent;
      const kind = schemaBuilders.get(builder);
      const direct = ts.isCallExpression(call) && call.expression === reference;
      const first = direct ? call.arguments[0] : undefined;
      const literal = first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) ? first.text : undefined;
      if (inSchema && kind && literal !== undefined) scan.objects.push({ kind, name: literal, file, line: lineOf(reference) });
      else unsupported(reference, `${builder} is used in a way the guardian cannot attribute`);
    };
    const visit = (node: ts.Node) => {
      // Import bindings and re-exports from pg-core were handled above.
      if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) return;
      if (ts.isCallExpression(node) && node.arguments.length > 0) {
        const callee = node.expression;
        const loader = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require");
        const [first] = node.arguments;
        if (loader && first && ts.isStringLiteralLike(first) && first.text === pgCore) unsupported(node, `loads ${pgCore} at runtime`);
      }
      if (ts.isIdentifier(node) && (locals.has(node.text) || namespaces.has(node.text))) {
        const parent = node.parent;
        const notAReference =
          (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          (ts.isQualifiedName(parent) && parent.right === node) ||
          (ts.isPropertyAssignment(parent) && parent.name === node);
        if (!notAReference) {
          if (!namespaces.has(node.text)) {
            check(node, locals.get(node.text) as string);
          } else if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
            if (schemaBuilders.has(parent.name.text)) check(parent, parent.name.text);
          } else if (ts.isQualifiedName(parent) && parent.left === node) {
            if (schemaBuilders.has(parent.right.text)) unsupported(parent, `${parent.right.text} is referenced as a type`);
          } else {
            unsupported(node, `the ${pgCore} namespace ${node.text} is used indirectly`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  schemaScans.set(project, scan);
  return scan;
}

export function checkTables(project: Project): Violation[] {
  const { objects, unsupported } = schemaObjects(project);
  const violations: Violation[] = [...unsupported];
  for (const { kind, name, file, line } of objects) {
    const owner = ownerOf(project, file);
    const prefix = owner && "tablePrefix" in owner ? owner.tablePrefix : undefined;
    if (!prefix || !name.startsWith(prefix)) {
      violations.push({
        guardian: "tables",
        key: `${kind} ${name} [prefix]`,
        message: `${file}:${line} ${kind} ${name} does not carry the prefix of its owner ${owner?.name ?? "(none)"} (${prefix ?? "no prefix"})`,
      });
    }
    const all = objects.filter((other) => other.name === name);
    if (all.length > 1) {
      violations.push({
        guardian: "tables",
        key: `name ${name} [duplicate]`,
        message: `${name} is declared ${all.length} times: ${all.map((o) => `${o.kind} in ${o.file}:${o.line}`).join(", ")}`,
      });
    }
  }
  for (const edge of importGraph(project).edges) {
    if (edge.to === undefined || path.posix.basename(edge.to) !== "schema.ts") continue;
    const from = ownerOf(project, edge.from);
    const to = ownerOf(project, edge.to);
    if (from && to && from.name !== to.name) {
      violations.push({
        guardian: "tables",
        key: `${edge.from} -> ${edge.to} [schema-import]`,
        message: `${edge.from}:${edge.line} (${from.name}) imports the schema of ${to.name}`,
      });
    }
  }
  return unique(violations);
}

// ---------------------------------------------------------------- 3. migrations

export interface SqlTouch {
  kind: "table" | "index" | "extension" | "type" | "view" | "sequence";
  name: string;
}

export function checkMigrations(project: Project, read: (file: string) => string): Violation[] {
  const violations: Violation[] = [];
  for (const file of project.files.filter((f) => migrationFile.test(f))) {
    const ownerName = migrationName.exec(file)?.[1];
    if (ownerName === undefined) {
      violations.push({ guardian: "migrations", key: `${file} [name]`, message: `${file} does not match drizzle/NNNN_<owner>_<description>.sql` });
      continue;
    }
    const owner = project.owners.find((o) => o.name === ownerName);
    if (!owner) {
      violations.push({ guardian: "migrations", key: `${file} [unknown-owner]`, message: `${file} names ${ownerName}, which is not in owners.json` });
      continue;
    }
    const prefix = "tablePrefix" in owner ? owner.tablePrefix : undefined;
    for (const touch of touchedBySql(read(file))) {
      if (touch.kind === "extension") {
        if (owner.kind !== "platform") {
          violations.push({ guardian: "migrations", key: `${file} -> ${touch.name} [extension]`, message: `${file}: only platform migrations manage extensions (${touch.name})` });
        }
      } else if (!prefix || !touch.name.startsWith(prefix)) {
        violations.push({
          guardian: "migrations",
          key: `${file} -> ${touch.name} [foreign-${touch.kind}]`,
          message: `${file} (${owner.name}, prefix ${prefix ?? "none"}) touches ${touch.kind} ${touch.name}`,
        });
      }
    }
  }
  return unique(violations);
}

interface SqlToken {
  text: string; // lowercased unless quoted
  quoted: boolean;
}

// Escape strings (E'…\'…') come before plain strings: read as plain, their \' would end the
// literal early and the rest of the script would be swallowed as a string.
const sqlTokenPattern =
  /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[Ee]'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)|'(?:[^']|'')*(?:'|$)|"((?:[^"]|"")*)"|\$[A-Za-z_]*\$|([A-Za-z_][A-Za-z0-9_$]*)|[\s\S]/gy;

/**
 * Lexes just enough SQL to find what a statement targets: comments and string
 * literals are dropped; dollar-quoted bodies are kept as code, since they hold
 * function and DO bodies that can touch tables too.
 */
function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  for (const match of sql.matchAll(sqlTokenPattern)) {
    const [text, quoted, word] = match;
    if (quoted !== undefined) tokens.push({ text: quoted.replaceAll('""', '"'), quoted: true });
    else if (word !== undefined) tokens.push({ text: word.toLowerCase(), quoted: false });
    else if (text.length === 1 && !/\s/.test(text) && text !== "'") tokens.push({ text, quoted: false });
  }
  return tokens;
}

// A DML keyword preceded by one of these is part of a trigger, grant, lock or ON CONFLICT clause, not a statement.
const notStatement = new Set(["on", "for", "do", "or", "before", "after", "key", "of", "grant", "revoke", ","]);
const tableModifiers = new Set(["global", "local", "temp", "temporary", "unlogged", "foreign"]);
const viewModifiers = new Set(["or", "replace", "temp", "temporary", "recursive", "materialized"]);
const ruleModifiers = new Set(["or", "replace", "constraint"]);
const sequenceModifiers = new Set(["temp", "temporary", "unlogged"]);
const ddlVerbs = ["create", "alter", "drop"];

/**
 * Objects a SQL script creates, alters, drops, comments on or writes to: tables
 * (also through indexes, triggers, policies and rules), indexes, types, views,
 * sequences and extensions. References (FKs) do not count.
 */
export function touchedBySql(sql: string): SqlTouch[] {
  const tokens = tokenizeSql(sql);
  const touches: SqlTouch[] = [];
  const word = (i: number, ...words: string[]) => {
    const token = tokens[i];
    return token !== undefined && !token.quoted && words.includes(token.text);
  };
  const skip = (i: number, ...words: string[]) => {
    while (word(i, ...words)) i++;
    return i;
  };
  // A possibly schema-qualified name: its parts and the index after it.
  const qualified = (i: number): [string[], number] => {
    const token = tokens[i];
    if (!token || (!token.quoted && !/^[a-z_]/.test(token.text))) return [[], i];
    const parts = [token.text];
    i++;
    while (word(i, ".") && tokens[i + 1]) {
      parts.push((tokens[i + 1] as SqlToken).text);
      i += 2;
    }
    return [parts, i];
  };
  const names = (i: number, kind: SqlTouch["kind"], list: boolean): number => {
    for (;;) {
      const [parts, after] = qualified(i);
      const last = parts.at(-1);
      if (last !== undefined) touches.push({ kind, name: last });
      if (!list || !word(after, ",")) return after;
      i = after + 1;
    }
  };
  const verbBefore = (i: number, modifiers: Set<string>) => {
    let j = i - 1;
    while (j >= 0 && word(j, ...modifiers)) j--;
    return tokens[j]?.quoted ? undefined : tokens[j]?.text;
  };
  // Index of the first unquoted `target` word after i within the statement, or -1.
  const find = (i: number, target: string) => {
    for (let j = i + 1; j < tokens.length && !word(j, ";"); j++) if (word(j, target)) return j;
    return -1;
  };

  tokens.forEach((token, i) => {
    if (token.quoted) return;
    const previous = tokens[i - 1];
    const afterKeyword = previous !== undefined && !previous.quoted && notStatement.has(previous.text);
    switch (token.text) {
      case "table": {
        const verb = verbBefore(i, tableModifiers);
        if (verb === undefined || !ddlVerbs.includes(verb)) break;
        const after = names(skip(i + 1, "if", "not", "exists", "only"), "table", verb === "drop");
        if (verb === "alter" && word(after, "rename") && word(after + 1, "to")) names(after + 2, "table", false);
        break;
      }
      case "index": {
        const verb = verbBefore(i, new Set(["unique"]));
        if (verb === "create") {
          const on = find(i, "on");
          if (on !== -1) names(skip(on + 1, "only"), "table", false);
        } else if (verb === "drop") {
          names(skip(i + 1, "concurrently", "if", "exists"), "index", true);
        }
        break;
      }
      case "trigger":
      case "policy":
      case "rule": {
        const verb = verbBefore(i, ruleModifiers);
        if (verb === undefined || !ddlVerbs.includes(verb)) break;
        // CREATE RULE r AS ON <event> TO <table>; everything else names its table after ON.
        const target = find(i, token.text === "rule" && verb === "create" ? "to" : "on");
        if (target !== -1) names(skip(target + 1, "only"), "table", false);
        break;
      }
      case "comment":
        if (!word(i + 1, "on")) break;
        if (word(i + 2, "table")) {
          names(i + 3, "table", false);
        } else if (word(i + 2, "column")) {
          const [parts] = qualified(i + 3);
          const table = parts.at(-2);
          if (table !== undefined) touches.push({ kind: "table", name: table });
        }
        break;
      case "view": {
        const verb = verbBefore(i, viewModifiers);
        if (verb !== undefined && ddlVerbs.includes(verb)) names(skip(i + 1, "if", "not", "exists"), "view", verb === "drop");
        break;
      }
      case "type":
      case "sequence": {
        const verb = verbBefore(i, token.text === "sequence" ? sequenceModifiers : new Set());
        if (verb !== undefined && ddlVerbs.includes(verb)) {
          names(skip(i + 1, "if", "not", "exists"), token.text as "type" | "sequence", verb === "drop");
        }
        break;
      }
      case "extension":
        if (word(i - 1, ...ddlVerbs)) {
          touches.push({ kind: "extension", name: qualified(skip(i + 1, "if", "not", "exists"))[0].at(-1) ?? "?" });
        }
        break;
      case "into":
        if (word(i - 1, "insert", "merge")) names(i + 1, "table", false);
        break;
      case "from":
        if (word(i - 1, "delete")) names(skip(i + 1, "only"), "table", false);
        break;
      case "update":
        if (!afterKeyword) names(skip(i + 1, "only"), "table", false);
        break;
      case "truncate":
        if (!afterKeyword) names(skip(i + 1, "table", "only"), "table", true);
        break;
    }
  });
  return touches;
}

// ---------------------------------------------------------------- 4. surfaces

const surfaceFolder = /(^|\/)(jobs|tools)\//;

export function checkSurfaces(project: Project): Violation[] {
  const violations: Violation[] = [];
  for (const edge of importGraph(project).edges) {
    if (edge.to === undefined) continue;
    const from = ownerOf(project, edge.from);
    const isSurface = from?.kind === "composition" || surfaceFolder.test(edge.from);
    const to = ownerOf(project, edge.to);
    if (!isSurface || to?.kind !== "core" || to.name === from?.name || edge.to === to.publicSurface) continue;
    violations.push({
      guardian: "surfaces",
      key: `${edge.from} -> ${edge.to} [surface]`,
      message: `${edge.from}:${edge.line} uses core ${to.name} through ${edge.to} instead of ${to.publicSurface}`,
    });
  }
  return unique(violations);
}

// ---------------------------------------------------------------- 6. model SDK

const modelSdk =
  /^(ai|openai|@ai-sdk\/[^/]+|@openrouter\/[^/]+|@anthropic-ai\/[^/]+|@google\/genai|@google\/generative-ai|@mistralai\/[^/]+)(\/|$)/;

// The MCP client is a protocol client, not a model SDK: the `tools` core may use it. Only the root of the package:
// `@ai-sdk/mcp/mcp-stdio` starts local processes and no core needs it.
const mcpClient = /^@ai-sdk\/mcp$/;

// The MCP server SDK speaks the protocol for one surface, the admin's endpoint: no core depends on it.
const mcpServerSdk = /^@modelcontextprotocol\//;
const mcpSurface = "src/app/api/mcp/";

/**
 * Only the owner named `models` may import a model SDK or talk to OpenRouter. The one
 * exception is the exact specifier `@ai-sdk/mcp` (no subpath), which the owner named `tools` may also
 * import; every other `@ai-sdk/*`, `ai` and OpenRouter stay models-only there too.
 * `@modelcontextprotocol/*` is imported only under `src/app/api/mcp/`.
 */
export function checkModelSdk(project: Project): Violation[] {
  const violations: Violation[] = [];
  const isModels = (file: string) => ownerOf(project, file)?.name === "models";
  const isTools = (file: string) => ownerOf(project, file)?.name === "tools";
  for (const edge of importGraph(project).edges) {
    if (edge.to === undefined && mcpServerSdk.test(edge.specifier) && !edge.from.startsWith(mcpSurface)) {
      violations.push({
        guardian: "model-sdk",
        key: `${edge.from} -> ${edge.specifier} [model-sdk]`,
        message: `${edge.from}:${edge.line} imports ${edge.specifier}; only ${mcpSurface} may`,
      });
    }
    if (edge.to !== undefined || !modelSdk.test(edge.specifier) || isModels(edge.from)) continue;
    if (mcpClient.test(edge.specifier) && isTools(edge.from)) continue;
    violations.push({
      guardian: "model-sdk",
      key: `${edge.from} -> ${edge.specifier} [model-sdk]`,
      message: `${edge.from}:${edge.line} imports ${edge.specifier}; only the models core may`,
    });
  }
  // Raw HTTP to OpenRouter bypasses the SDK check: any literal naming its host counts.
  for (const file of project.files.filter((f) => /\.tsx?$/.test(f) && !isModels(f))) {
    const source = sourceFile(project, file);
    if (!source.text.toLowerCase().includes("openrouter.ai")) continue;
    let count = 0;
    const visit = (node: ts.Node) => {
      const literal = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
      if (literal && node.text.toLowerCase().includes("openrouter.ai")) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        violations.push({
          guardian: "model-sdk",
          key: `${file}#${++count} [openrouter-url]`,
          message: `${file}:${line} names openrouter.ai; only the models core may`,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return unique(violations);
}

// ---------------------------------------------------------------- 8. channels

export interface CoreExports {
  values: string[];
  types: string[];
  /** Value exports whose declaration lives in a schema.ts: tables must not leave their owner. */
  schemaValues: string[];
  /**
   * Function exports with a parameter that accepts a `Scope` (platform/domain), or whose parameter has a property
   * that does: reads and writes made on behalf of someone. Null when the project declares no `Scope` to look for.
   */
  scoped: string[] | null;
  /** The `scoped` exports whose return value, once awaited, is not nothing or ids only (see `carriesData`). */
  returnsData: string[];
}

const exportsCache = new WeakMap<Project, Map<string, CoreExports>>();
const scopeDeclaration = "src/platform/domain/scope.ts";

/** Value and type exports of every core's index.ts, with re-exports and `export *` expanded by the type checker. */
export function coreExports(project: Project): Map<string, CoreExports> {
  const cached = exportsCache.get(project);
  if (cached) return cached;
  const result = new Map<string, CoreExports>();
  const surfaces = project.owners.flatMap((owner) =>
    owner.kind === "core" && project.files.includes(owner.publicSurface) ? [[owner.name, path.join(project.root, owner.publicSurface)] as const] : [],
  );
  if (surfaces.length > 0) {
    const scopeFile = path.join(project.root, scopeDeclaration);
    const rootNames = [...surfaces.map(([, file]) => file), ...(existsSync(scopeFile) ? [scopeFile] : [])];
    const program = ts.createProgram({ rootNames, options: { ...project.compilerOptions, noEmit: true } });
    const checker = program.getTypeChecker();
    const scopeAlias = program.getSourceFile(scopeFile)?.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === "Scope");
    const scopeSymbol = scopeAlias && checker.getSymbolAtLocation((scopeAlias as ts.TypeAliasDeclaration).name);
    const scopeType = scopeSymbol && checker.getDeclaredTypeOfSymbol(scopeSymbol);
    const holdsScope = (type: ts.Type) =>
      scopeType !== undefined &&
      constituents(type).some((t) => !(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never)) && checker.isTypeAssignableTo(t, scopeType));
    // A parameter is a Scope, or an object with a Scope as a direct property (one level, not deeper).
    const acceptsScope = (type: ts.Type) =>
      holdsScope(type) ||
      constituents(type).some((t) => checker.getPropertiesOfType(t).some((property) => holdsScope(checker.getTypeOfSymbol(property))));
    for (const [name, file] of surfaces) {
      const source = program.getSourceFile(file);
      const symbol = source && checker.getSymbolAtLocation(source);
      const exports: CoreExports = { values: [], types: [], schemaValues: [], scoped: scopeType ? [] : null, returnsData: [] };
      for (const exported of symbol ? checker.getExportsOfModule(symbol) : []) {
        if (!isValueExport(checker, exported)) {
          exports.types.push(exported.name);
          continue;
        }
        exports.values.push(exported.name);
        const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        const fromSchema = target.declarations?.some((d) => path.basename(d.getSourceFile().fileName) === "schema.ts");
        if (fromSchema) exports.schemaValues.push(exported.name);
        const signatures = checker.getTypeOfSymbol(target).getCallSignatures();
        const takesScope = signatures.filter((signature) => signature.parameters.some((p) => acceptsScope(checker.getTypeOfSymbol(p))));
        if (takesScope.length === 0) continue;
        exports.scoped?.push(exported.name);
        const returned = (signature: ts.Signature) => {
          const type = checker.getReturnTypeOfSignature(signature);
          return checker.getAwaitedType(type) ?? type;
        };
        if (takesScope.some((signature) => carriesData(checker, returned(signature)))) exports.returnsData.push(exported.name);
      }
      result.set(name, exports);
    }
  }
  exportsCache.set(project, result);
  return result;
}

const constituents = (type: ts.Type) => (type.isUnion() ? type.types : [type]);

/**
 * Whether a returned type is more than nothing: `void`, `undefined`, `null` and `never`, or an object
 * whose every property is called `id` or ends in `Id` and holds a string, number or bigint, carry no
 * data. Anything else does (a string, a boolean, a list, a page, an object with any other property).
 */
function carriesData(checker: ts.TypeChecker, type: ts.Type): boolean {
  const nothing = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never;
  const identifier = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike;
  return constituents(type).some((t) => {
    if (t.flags & nothing) return false;
    if (!(t.flags & ts.TypeFlags.Object) || checker.isArrayType(t) || t.getCallSignatures().length > 0) return true;
    return checker
      .getPropertiesOfType(t)
      .some((property) => !/^(id|.*Id)$/.test(property.name) || !(checker.getTypeOfSymbol(property).flags & identifier));
  });
}

function isValueExport(checker: ts.TypeChecker, exported: ts.Symbol): boolean {
  let symbol: ts.Symbol | undefined = exported;
  const seen = new Set<ts.Symbol>();
  while (symbol && !seen.has(symbol)) {
    seen.add(symbol);
    if (symbol.declarations?.some(isTypeOnlyDeclaration)) return false;
    if (!(symbol.flags & ts.SymbolFlags.Alias)) return (symbol.flags & ts.SymbolFlags.Value) !== 0;
    symbol = checker.getImmediateAliasedSymbol(symbol);
  }
  return true; // unresolvable alias: treat as a value so it has to be declared
}

function isTypeOnlyDeclaration(node: ts.Declaration): boolean {
  if (ts.isExportSpecifier(node) || ts.isImportSpecifier(node)) return node.isTypeOnly || node.parent.parent.isTypeOnly;
  if (ts.isImportClause(node)) return node.isTypeOnly;
  if (ts.isNamespaceImport(node) || ts.isNamespaceExport(node)) return node.parent.isTypeOnly;
  return false;
}

export function checkChannels(project: Project): Violation[] {
  const violations: Violation[] = [];
  for (const owner of project.owners) {
    if (owner.kind !== "core") continue;
    const exports = coreExports(project).get(owner.name);
    for (const value of exports?.values ?? []) {
      if (owner.channels.includes(value)) continue;
      violations.push({
        guardian: "channels",
        key: `${owner.name}.${value} [undeclared-channel]`,
        message: `${owner.publicSurface} exports ${value}, which is not among the channels of ${owner.name} in owners.json`,
      });
    }
    for (const value of exports?.schemaValues ?? []) {
      violations.push({
        guardian: "channels",
        key: `${owner.name}.${value} [schema-export]`,
        message: `${owner.publicSurface} exports ${value} from a schema.ts; tables stay inside their owner`,
      });
    }
  }
  return violations;
}

// ---------------------------------------------------------------- 5. scoped reads (registration)

/**
 * Guardian 5 only exercises the reads registered in scoped-reads.ts; this half makes
 * registering them mandatory. Every channel of a core that takes a `Scope` is either
 * registered (`core.channel`: a scopedReads, scopedLookups or adminOnlyReads case) or exempt
 * with its own reason. An exemption is for a write or command that returns nothing but ids:
 * the type checker reads its return type, and one that returns anything else is
 * `[exempt-returns-data]`; if it is admin-only, it registers in adminOnlyReads instead. Entries for
 * channels that no longer take a Scope are reported as stale.
 *
 * A channel takes a Scope when one of its parameters accepts one (`Scope`, `AdminScope`,
 * `Scope | undefined`) or has a direct property that does (`{ scope: Scope }`); a Scope nested
 * deeper is not followed. Throws when the project has no `Scope` type to look for.
 */
export function checkScopedRegistration(project: Project, registered: readonly string[], exempt: Record<string, string>): Violation[] {
  const violations: Violation[] = [];
  const report = (key: string, message: string) => violations.push({ guardian: "scoped-reads", key, message });
  const scoped = new Set<string>();
  for (const owner of project.owners) {
    if (owner.kind !== "core") continue;
    const exports = coreExports(project).get(owner.name);
    if (exports?.scoped === null) throw new Error(`${scopeDeclaration} does not declare the type Scope: the scoped-reads guardian cannot tell which channels take one`);
    for (const channel of exports?.scoped ?? []) {
      const name = `${owner.name}.${channel}`;
      scoped.add(name);
      if (Object.hasOwn(exempt, name) && exports?.returnsData.includes(channel)) {
        report(`${name} [exempt-returns-data]`, `${name} is exempt but returns more than ids: register it (admin-only commands in adminOnlyReads)`);
      } else if (!registered.includes(name) && !Object.hasOwn(exempt, name)) {
        report(`${name} [unregistered]`, `${owner.publicSurface} exports ${channel}, which takes a Scope: register it in scoped-reads.ts or list it as exempt with its reason`);
      }
    }
  }
  for (const name of registered) {
    if (!scoped.has(name)) report(`${name} [stale-registration]`, `scoped-reads.ts registers ${name}, which is not a channel that takes a Scope`);
  }
  for (const name of Object.keys(exempt)) {
    if (!scoped.has(name)) report(`${name} [stale-exemption]`, `scopedExempt lists ${name}, which is not a channel that takes a Scope`);
  }
  return violations;
}

// ---------------------------------------------------------------- metatest

export function readProjectFile(project: Project): (file: string) => string {
  return (file) => ts.sys.readFile(path.join(project.root, file)) ?? "";
}

export const staticGuardians: Partial<Record<GuardianId, (project: Project) => Violation[]>> = {
  imports: checkImports,
  tables: checkTables,
  migrations: (project) => checkMigrations(project, readProjectFile(project)),
  surfaces: checkSurfaces,
  "model-sdk": checkModelSdk,
  channels: checkChannels,
};

/** The map, the ratchet and the tree agree: every entry is live and every file and schema object has exactly one owner. */
export function checkMeta(project: Project): Violation[] {
  const violations: Violation[] = [];
  const meta = (key: string, message: string) => violations.push({ guardian: "meta", key, message });

  for (const owner of project.owners) {
    for (const glob of owner.paths) {
      if (!project.liveFiles.some((file) => matchesGlob(file, glob))) {
        meta(`owner ${owner.name}: ${glob} [no-live-files]`, `owners.json: no file matches ${glob} of ${owner.name}`);
      }
    }
    if (owner.kind !== "core") continue;
    if (!project.files.includes(owner.publicSurface)) {
      meta(`owner ${owner.name} [missing-surface]`, `owners.json: ${owner.publicSurface} does not exist`);
    }
    const values = coreExports(project).get(owner.name)?.values ?? [];
    for (const channel of owner.channels.filter((c) => !values.includes(c))) {
      meta(`${owner.name}.${channel} [missing-channel]`, `owners.json: ${owner.name} declares channel ${channel}, which ${owner.publicSurface} does not export as a value`);
    }
  }

  for (const file of project.liveFiles.filter((f) => ungovernedScript.test(f))) {
    meta(`${file} [script-extension]`, `${file}: no guardian parses this extension; use .ts or .tsx`);
  }

  for (const file of project.files) {
    const owners = ownersOf(project, file);
    if (owners.length !== 1) {
      const names = owners.map((o) => o.name).join(", ");
      meta(`${file} [owners:${owners.length}]`, `${file} must have exactly one owner, has ${owners.length}${names ? ` (${names})` : ""}`);
    }
  }

  const prefixed = project.owners.flatMap((owner) => ("tablePrefix" in owner && owner.tablePrefix ? [{ owner, prefix: owner.tablePrefix }] : []));
  for (const { kind, name } of schemaObjects(project).objects) {
    const owners = prefixed.filter(({ prefix }) => name.startsWith(prefix)).map(({ owner }) => owner.name);
    if (owners.length !== 1) {
      meta(`${kind} ${name} [owners:${owners.length}]`, `${kind} ${name} must match exactly one owner prefix, matches ${owners.length}`);
    }
  }

  const seen = new Set<string>();
  for (const entry of project.ratchet) {
    const id = `${entry.guardian}:${entry.key}`;
    if (seen.has(id)) meta(`ratchet ${id} [duplicate]`, `ratchet.json lists ${id} twice`);
    seen.add(id);
    const live = staticGuardians[entry.guardian]?.(project) ?? [];
    if (!live.some((violation) => violation.key === entry.key)) {
      meta(`ratchet ${id} [stale]`, `ratchet.json: ${id} no longer matches a violation; remove it (the ratchet only shrinks)`);
    }
  }
  return violations;
}

function unique(violations: Violation[]): Violation[] {
  const byKey = new Map(violations.map((violation) => [`${violation.guardian}:${violation.key}`, violation]));
  return [...byKey.values()];
}

// ---------------------------------------------------------------- 10. panel authorization

/** Calls that authorize a panel request, imported from `_auth/access` (src/app/(panel)/_auth/access.ts). */
export const panelGuards = ["requireScope", "requireAdmin"];

/**
 * `currentScope` reads the scope without enforcing it. Only these entry points, which handle
 * every status themselves, may open with it; anywhere else it is not a check. Keyed
 * `file#export`; an entry that stops relying on it fails the guardian.
 */
export const currentScopeEntries: Record<string, string> = {
  "src/app/(panel)/login/page.tsx#default": "sends a signed-in user on and shows the denied notice without redirecting",
  "src/app/(panel)/change-password/page.tsx#default": "serves a user pending a password change, whom requireScope sends here",
  "src/app/(panel)/change-password/actions.ts#changePasswordAction": "the change itself, for that same user",
};

/**
 * Entry points that authorize on their own terms, keyed `file#export`, with the reason.
 * Short on purpose: an entry that stops needing its exception fails the guardian.
 */
export const panelAuthExceptions: Record<string, string> = {
  "src/app/(panel)/login/actions.ts#signInAction": "signs in: there is no session to check yet",
  "src/app/(panel)/_auth/actions.ts#signOutAction":
    "ends whatever session the request carries, also a denied one or one pending a password change",
  "src/app/dev/ui/_actions.ts#noop": "the UI gallery's do-nothing stand-in, which throws in production",
  "src/app/dev/ui/templates/tools/_actions.ts#keepState": "the UI gallery's do-nothing stand-in for an action that keeps state, which throws in production",
};

/** The route's own params: awaiting them before the check is the only thing allowed. */
const requestInputs = new Set(["params", "searchParams"]);

type PanelProblem = "no-check" | "late-check" | "misplaced-check" | "current-scope";

/**
 * Entry points: every exported function of a page.tsx or route.ts(x) under src/app/(panel)
 * (generateMetadata included) and of a "use server" file under src/app. Each body opens with
 * the check as a top-level statement, awaited: `await requireScope()`,
 * `const x = await requireAdmin()`, or a `Promise.all` of the check and `params`/
 * `searchParams`. Before it, only statements that await `params` or `searchParams`.
 * The guard must be imported from `_auth/access`; `currentScope` counts only for
 * `currentScopeEntries`. Inline "use server" functions and exports this guardian cannot
 * follow (any non-type `export { … }` or `export * from`, `export default <expression>`) fail.
 */
export function checkPanelAuth(
  project: Project,
  exceptions: Record<string, string> = panelAuthExceptions,
  currentScopeAllowed: Record<string, string> = currentScopeEntries,
): Violation[] {
  const violations: Violation[] = [];
  const seenExceptions = new Set<string>();
  const seenCurrentScope = new Set<string>();
  const report = (key: string, message: string) => violations.push({ guardian: "panel-auth", key, message });
  const messages: Record<PanelProblem, string> = {
    "no-check": `never calls ${panelGuards.join(" or ")} imported from _auth/access`,
    "late-check": `does something other than awaiting params or searchParams before its check`,
    "misplaced-check": `calls its check without awaiting it as a top-level statement (inside if, try, a callback, an expression…)`,
    "current-scope": `opens with currentScope, which does not enforce the scope; use requireScope or requireAdmin`,
  };

  for (const file of project.files.filter((f) => /^src\/app\/.*\.tsx?$/.test(f))) {
    const source = sourceFile(project, file);
    for (const inline of inlineServerFunctions(source)) {
      report(`${file}#${inline} [inline-server-action]`, `${file}: inline "use server" function ${inline}; move it to a "use server" file`);
    }
    const panelEntry = file.startsWith("src/app/(panel)/") && /\/(page|route)\.tsx?$/.test(file);
    if (!panelEntry && !hasUseServer(source.statements)) continue;

    const guards = guardImports(source);
    for (const entry of exportedFunctions(source)) {
      const key = `${file}#${entry.name}`;
      if (entry.body === undefined) {
        report(`${key} [unsupported-export]`, `${file}: cannot follow the export ${entry.name}; export the function itself`);
        continue;
      }
      if (Object.hasOwn(exceptions, key)) {
        seenExceptions.add(key);
        continue;
      }
      const allowCurrent = Object.hasOwn(currentScopeAllowed, key);
      const problem = checkOpening(entry.body, guards, allowCurrent);
      if (problem === undefined) {
        if (allowCurrent && opensWith(entry.body, guards, ["currentScope"])) seenCurrentScope.add(key);
        continue;
      }
      report(`${key} [${problem}]`, `${key} ${messages[problem]}`);
    }
  }
  for (const key of Object.keys(exceptions)) {
    if (!seenExceptions.has(key)) report(`${key} [stale-exception]`, `panel-auth exception ${key} matches no entry point that skips the check`);
  }
  for (const key of Object.keys(currentScopeAllowed)) {
    if (!seenCurrentScope.has(key)) report(`${key} [stale-current-scope]`, `${key} no longer opens with currentScope; remove it from currentScopeEntries`);
  }
  return violations;
}

function hasUseServer(statements: ts.NodeArray<ts.Statement>): boolean {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === "use server") return true;
  }
  return false;
}

function inlineServerFunctions(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node) && "body" in node && node.body && ts.isBlock(node.body) && hasUseServer(node.body.statements)) {
      found.push(node.name && ts.isIdentifier(node.name) ? node.name.text : `line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Local name -> imported name, for the guards imported from a module ending in `_auth/access`. */
function guardImports(source: ts.SourceFile): Map<string, string> {
  const guards = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!/(^|\/)_auth\/access$/.test(statement.moduleSpecifier.text) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (!element.isTypeOnly) guards.set(element.name.text, (element.propertyName ?? element.name).text);
    }
  }
  return guards;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

const isData = (node: ts.Expression) =>
  ts.isLiteralExpression(node) ||
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword;

/** Exported functions with their bodies; `body` is undefined for an export this guardian cannot follow. */
function exportedFunctions(source: ts.SourceFile): Array<{ name: string; body: ts.ConciseBody | undefined }> {
  const entries: Array<{ name: string; body: ts.ConciseBody | undefined }> = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      const name = hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : (statement.name?.text ?? "default");
      entries.push({ name, body: statement.body });
    } else if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer;
        const fn = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : undefined;
        // Route segment config such as `export const dynamic = "force-dynamic"` is data, not an entry point.
        if (!fn && init && isData(init)) continue;
        entries.push({ name: declaration.name.getText(source), body: fn?.body });
      }
    } else if (ts.isExportAssignment(statement)) {
      entries.push({ name: "default", body: undefined });
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      // With or without a module specifier: the exported function lives where this guardian does not look.
      const clause = statement.exportClause;
      if (clause === undefined) entries.push({ name: "*", body: undefined });
      else if (ts.isNamespaceExport(clause)) entries.push({ name: clause.name.text, body: undefined });
      else for (const element of clause.elements) if (!element.isTypeOnly) entries.push({ name: element.name.text, body: undefined });
    }
  }
  return entries;
}

const isRequestInput = (node: ts.Expression) => ts.isIdentifier(node) && requestInputs.has(node.text);

function isCallTo(node: ts.Node, guards: Map<string, string>, names: readonly string[]): boolean {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.includes(guards.get(node.expression.text) ?? "");
}

const promiseAllElements = (node: ts.Expression): readonly ts.Expression[] | undefined => {
  if (!ts.isCallExpression(node) || node.expression.getText() !== "Promise.all") return undefined;
  const list = node.arguments[0];
  return node.arguments.length === 1 && list && ts.isArrayLiteralExpression(list) ? list.elements : undefined;
};

/** The awaited expression of `await x;` or `const … = await x;`, or undefined for any other statement. */
function awaitedBy(statement: ts.Statement): ts.Expression | undefined {
  let expression: ts.Expression | undefined;
  if (ts.isExpressionStatement(statement)) expression = statement.expression;
  else if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
    expression = statement.declarationList.declarations[0]?.initializer;
  }
  return expression && ts.isAwaitExpression(expression) ? expression.expression : undefined;
}

/** `await params`, `await searchParams` or `await Promise.all([params, searchParams])`. */
function awaitsInputsOnly(statement: ts.Statement): boolean {
  const awaited = awaitedBy(statement);
  if (awaited === undefined) return false;
  return isRequestInput(awaited) || (promiseAllElements(awaited)?.every(isRequestInput) ?? false);
}

/** The statement awaits one of `names` directly or inside a Promise.all of it and the route params. */
function awaitsGuard(statement: ts.Statement, guards: Map<string, string>, names: readonly string[]): boolean {
  const awaited = awaitedBy(statement);
  if (awaited === undefined) return false;
  if (isCallTo(awaited, guards, names)) return true;
  const elements = promiseAllElements(awaited);
  return (
    elements !== undefined &&
    elements.some((e) => isCallTo(e, guards, names)) &&
    elements.every((e) => isCallTo(e, guards, names) || isRequestInput(e))
  );
}

/** The first statement that is not an await of the route params awaits one of `names`. */
function opensWith(body: ts.ConciseBody, guards: Map<string, string>, names: readonly string[]): boolean {
  if (!ts.isBlock(body)) return false;
  const first = body.statements.find((statement) => !awaitsInputsOnly(statement));
  return first !== undefined && awaitsGuard(first, guards, names);
}

function checkOpening(body: ts.ConciseBody, guards: Map<string, string>, allowCurrent: boolean): PanelProblem | undefined {
  const names = allowCurrent ? [...panelGuards, "currentScope"] : panelGuards;
  if (opensWith(body, guards, names)) return undefined;
  if (opensWith(body, guards, ["currentScope"])) return "current-scope";
  const statements = ts.isBlock(body) ? body.statements : [];
  if (statements.some((statement) => awaitsGuard(statement, guards, names))) return "late-check";
  return callsAnywhere(body, guards, names) ? "misplaced-check" : "no-check";
}

/** Any call to one of `names`, at any depth (nested functions included). */
function callsAnywhere(body: ts.Node, guards: Map<string, string>, names: readonly string[]): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (isCallTo(node, guards, names)) found = true;
    else ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}