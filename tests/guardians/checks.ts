import path from "node:path";

import ts from "@typescript/typescript6";

import {
  importGraph,
  migrationFile,
  migrationName,
  ownerOf,
  ownersOf,
  sourceFile,
  type GuardianId,
  type Owner,
  type Project,
  type Violation,
} from "./project";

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
    }
  }
  for (const cycle of findCycles(graph.edges)) {
    const chain = cycle.join(" -> ");
    violations.push({ guardian: "imports", key: `cycle [${chain}]`, message: `import cycle: ${chain}` });
  }
  return unique(violations);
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

/** One concrete cycle per strongly connected component, starting at its smallest file. */
function findCycles(edges: { from: string; to?: string }[]): string[][] {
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

  const cycles: string[][] = [];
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
    cycles.push([...chain, start]);
  }
  return cycles;
}

// ---------------------------------------------------------------- 2. tables

export interface TableDeclaration {
  /** Undefined when the name is not a string literal. */
  table: string | undefined;
  file: string;
  line: number;
}

/** `pgTable("name", …)` calls in every governed schema.ts, through any local name or namespace of drizzle-orm/pg-core. */
export function tableDeclarations(project: Project): TableDeclaration[] {
  const declarations: TableDeclaration[] = [];
  for (const file of project.files.filter((f) => path.posix.basename(f) === "schema.ts")) {
    const source = sourceFile(project, file);
    const names = new Set<string>();
    const namespaces = new Set<string>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      if (statement.moduleSpecifier.text !== "drizzle-orm/pg-core") continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if ((element.propertyName ?? element.name).text === "pgTable") names.add(element.name.text);
        }
      }
    }
    const isPgTable = (callee: ts.Expression) =>
      (ts.isIdentifier(callee) && names.has(callee.text)) ||
      (ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        namespaces.has(callee.expression.text) &&
        callee.name.text === "pgTable");
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && isPgTable(node.expression)) {
        const [first] = node.arguments;
        const literal = first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first));
        declarations.push({
          table: literal ? first.text : undefined,
          file,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return declarations;
}

export function checkTables(project: Project): Violation[] {
  const violations: Violation[] = [];
  const declarations = tableDeclarations(project);
  for (const declaration of declarations) {
    const { table, file, line } = declaration;
    if (table === undefined) {
      violations.push({ guardian: "tables", key: `${file} [dynamic-table-name]`, message: `${file}:${line} table name is not a string literal` });
      continue;
    }
    const owner = ownerOf(project, file);
    const prefix = owner && "tablePrefix" in owner ? owner.tablePrefix : undefined;
    if (!prefix || !table.startsWith(prefix)) {
      violations.push({
        guardian: "tables",
        key: `table ${table} [prefix]`,
        message: `${file}:${line} table ${table} does not carry the prefix of its owner ${owner?.name ?? "(none)"} (${prefix ?? "no prefix"})`,
      });
    }
    const all = declarations.filter((other) => other.table === table);
    if (all.length > 1) {
      violations.push({
        guardian: "tables",
        key: `table ${table} [duplicate]`,
        message: `table ${table} is declared ${all.length} times: ${all.map((d) => `${d.file}:${d.line}`).join(", ")}`,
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
  kind: "table" | "index" | "extension";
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

const sqlTokenPattern = /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*(?:'|$)|"((?:[^"]|"")*)"|\$[A-Za-z_]*\$|([A-Za-z_][A-Za-z0-9_$]*)|[\s\S]/gy;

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

/** Tables (and indexes and extensions) that a SQL script creates, alters, drops or writes to. References (FKs) do not count. */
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
  // A possibly schema-qualified name; returns the last part and the index after it.
  const name = (i: number): [string | undefined, number] => {
    const token = tokens[i];
    if (!token || (!token.quoted && !/^[a-z_]/.test(token.text))) return [undefined, i];
    let last = token.text;
    i++;
    while (word(i, ".") && tokens[i + 1]) {
      last = (tokens[i + 1] as SqlToken).text;
      i += 2;
    }
    return [last, i];
  };
  const names = (i: number, kind: SqlTouch["kind"], list: boolean) => {
    for (;;) {
      const [found, after] = name(i);
      if (found !== undefined) touches.push({ kind, name: found });
      if (!list || !word(after, ",")) return;
      i = after + 1;
    }
  };
  const verbBefore = (i: number, modifiers: Set<string>) => {
    let j = i - 1;
    while (j >= 0 && word(j, ...modifiers)) j--;
    return tokens[j]?.quoted ? undefined : tokens[j]?.text;
  };

  tokens.forEach((token, i) => {
    if (token.quoted) return;
    const previous = tokens[i - 1];
    const afterKeyword = previous !== undefined && !previous.quoted && notStatement.has(previous.text);
    switch (token.text) {
      case "table": {
        const verb = verbBefore(i, tableModifiers);
        if (verb === "create" || verb === "alter" || verb === "drop") {
          names(skip(i + 1, "if", "not", "exists", "only"), "table", verb === "drop");
        }
        break;
      }
      case "index": {
        const verb = verbBefore(i, new Set(["unique"]));
        if (verb === "create") {
          let j = i + 1;
          while (j < tokens.length && !word(j, "on", ";")) j++;
          if (word(j, "on")) names(skip(j + 1, "only"), "table", false);
        } else if (verb === "drop") {
          names(skip(i + 1, "concurrently", "if", "exists"), "index", true);
        }
        break;
      }
      case "extension":
        if (word(i - 1, "create", "alter", "drop")) {
          touches.push({ kind: "extension", name: name(skip(i + 1, "if", "not", "exists"))[0] ?? "?" });
        }
        break;
      case "into":
        if (word(i - 1, "insert")) names(i + 1, "table", false);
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

const modelSdk = /^(ai|@ai-sdk\/[^/]+|@openrouter\/[^/]+)(\/|$)/;

/** Only the owner named `models` may import the model SDK or OpenRouter. */
export function checkModelSdk(project: Project): Violation[] {
  const violations: Violation[] = [];
  for (const edge of importGraph(project).edges) {
    if (edge.to !== undefined || !modelSdk.test(edge.specifier) || ownerOf(project, edge.from)?.name === "models") continue;
    violations.push({
      guardian: "model-sdk",
      key: `${edge.from} -> ${edge.specifier} [model-sdk]`,
      message: `${edge.from}:${edge.line} imports ${edge.specifier}; only the models core may`,
    });
  }
  return unique(violations);
}

// ---------------------------------------------------------------- 8. channels

export interface CoreExports {
  values: string[];
  types: string[];
}

const exportsCache = new WeakMap<Project, Map<string, CoreExports>>();

/** Value and type exports of every core's index.ts, with re-exports and `export *` expanded by the type checker. */
export function coreExports(project: Project): Map<string, CoreExports> {
  const cached = exportsCache.get(project);
  if (cached) return cached;
  const result = new Map<string, CoreExports>();
  const surfaces = project.owners.flatMap((owner) =>
    owner.kind === "core" && project.files.includes(owner.publicSurface) ? [[owner.name, path.join(project.root, owner.publicSurface)] as const] : [],
  );
  if (surfaces.length > 0) {
    const program = ts.createProgram({ rootNames: surfaces.map(([, file]) => file), options: { ...project.compilerOptions, noEmit: true } });
    const checker = program.getTypeChecker();
    for (const [name, file] of surfaces) {
      const source = program.getSourceFile(file);
      const symbol = source && checker.getSymbolAtLocation(source);
      const exports: CoreExports = { values: [], types: [] };
      for (const exported of symbol ? checker.getExportsOfModule(symbol) : []) {
        (isValueExport(checker, exported) ? exports.values : exports.types).push(exported.name);
      }
      result.set(name, exports);
    }
  }
  exportsCache.set(project, result);
  return result;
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
    for (const value of coreExports(project).get(owner.name)?.values ?? []) {
      if (owner.channels.includes(value)) continue;
      violations.push({
        guardian: "channels",
        key: `${owner.name}.${value} [undeclared-channel]`,
        message: `${owner.publicSurface} exports ${value}, which is not among the channels of ${owner.name} in owners.json`,
      });
    }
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

/** The map, the ratchet and the tree agree: every entry is live and every file and table has exactly one owner. */
export function checkMeta(project: Project): Violation[] {
  const violations: Violation[] = [];
  const meta = (key: string, message: string) => violations.push({ guardian: "meta", key, message });

  for (const owner of project.owners) {
    if (!project.liveFiles.some((file) => ownersOf(project, file).includes(owner))) {
      meta(`owner ${owner.name} [no-live-files]`, `owners.json: no file matches the paths of ${owner.name}`);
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

  for (const file of project.files) {
    const owners = ownersOf(project, file);
    if (owners.length !== 1) {
      const names = owners.map((o) => o.name).join(", ");
      meta(`${file} [owners:${owners.length}]`, `${file} must have exactly one owner, has ${owners.length}${names ? ` (${names})` : ""}`);
    }
  }

  const prefixed = project.owners.flatMap((owner) => ("tablePrefix" in owner && owner.tablePrefix ? [{ owner, prefix: owner.tablePrefix }] : []));
  for (const { table } of tableDeclarations(project)) {
    if (table === undefined) continue;
    const owners = prefixed.filter(({ prefix }) => table.startsWith(prefix)).map(({ owner }) => owner.name);
    if (owners.length !== 1) {
      meta(`table ${table} [owners:${owners.length}]`, `table ${table} must match exactly one owner prefix, matches ${owners.length}`);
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
