import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// TypeScript 7 (installed as `typescript`) has no programmatic API yet; the
// guardians use the compiler API of TypeScript 6.
import ts from "@typescript/typescript6";
import { z } from "zod";

/** Shared by the guardians: the owner map, the governed files and the import graph of a project root. */

export const repoRoot = path.resolve(import.meta.dirname, "../..");

/** Tests that build a TypeScript program take 1 to 2 s alone and longer under load: not a check to relax, the cost of the program. */
export const programTimeoutMs = 30_000;

/** A mini project under tests/guardians/fixtures/<name>, with its own owner map, ratchet and tsconfig. */
export const fixture = (name: string) => loadProject(path.join(import.meta.dirname, "fixtures", name));

export type GuardianId =
  | "imports"
  | "tables"
  | "migrations"
  | "surfaces"
  | "scoped-reads"
  | "model-sdk"
  | "public-config"
  | "channels"
  | "panel-auth"
  | "meta";

export interface Violation {
  guardian: GuardianId;
  /** Stable identifier (no line numbers) so the ratchet can name it. */
  key: string;
  message: string;
}

// ---------------------------------------------------------------- owner map

const ownerName = z.string().regex(/^[a-z][a-z0-9]*$/, "lowercase letters and digits (it appears in migration names)");
const paths = z.array(z.string().min(1)).min(1);
const tablePrefix = z.string().regex(/^[a-z]+_$/, "lowercase letters followed by _");

/** A channel is a name, or a name with the only owners allowed to import it. */
const channelEntry = z.union([
  z.string().min(1),
  z.strictObject({
    name: z.string().min(1),
    consumers: z
      .array(ownerName)
      .min(1)
      .refine((names) => new Set(names).size === names.length, "consumers must be unique"),
  }),
]);

const ownerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("platform"), paths, tablePrefix: tablePrefix.optional() }),
  z.strictObject({
    kind: z.literal("core"),
    level: z.int().min(0).max(6),
    paths,
    tablePrefix: tablePrefix.optional(),
    publicSurface: z.string().regex(/^src\/cores\/[a-z0-9]+\/index\.ts$/),
    channels: z.array(channelEntry),
  }),
  z.strictObject({ kind: z.literal("crosscut"), paths, tablePrefix: tablePrefix.optional() }),
  z.strictObject({ kind: z.literal("composition"), paths }),
  // Presentation owners import only themselves and the owners listed here.
  z.strictObject({ kind: z.literal("presentation"), paths, mayImport: z.array(ownerName).default([]) }),
]);

type RawOwner = z.infer<typeof ownerSchema>;
type CoreOwner = Omit<Extract<RawOwner, { kind: "core" }>, "channels"> & {
  /** Every channel name, restricted or not. */
  channels: string[];
  /** Channel name -> the only owners that may import it; channels absent from the map are open to any higher owner or composition. */
  consumers: Record<string, string[]>;
};

export type Owner = (Exclude<RawOwner, { kind: "core" }> | CoreOwner) & { name: string };

const ownersFileSchema = z.strictObject({ owners: z.record(ownerName, ownerSchema) });

/** Guardians whose violations may be accepted as known debt. Leaks of data or secrets never are. */
export const ratchetableGuardians = ["imports", "tables", "migrations", "surfaces", "model-sdk", "channels"] as const;

const ratchetSchema = z.array(
  z.strictObject({ guardian: z.enum(ratchetableGuardians), key: z.string().min(1), reason: z.string().min(1) }),
);

export type RatchetEntry = z.infer<typeof ratchetSchema>[number];

export function loadOwners(root: string): Owner[] {
  const parsed = ownersFileSchema.parse(readJson(path.join(root, "architecture/owners.json")));
  const owners: Owner[] = Object.entries(parsed.owners).map(([name, owner]): Owner => {
    if (owner.kind !== "core") return { ...owner, name };
    const channels: string[] = [];
    const consumers: Record<string, string[]> = {};
    for (const entry of owner.channels) {
      const channel = typeof entry === "string" ? entry : entry.name;
      if (channels.includes(channel)) throw new Error(`owners.json: ${name} lists channel ${channel} twice`);
      channels.push(channel);
      if (typeof entry !== "string") consumers[channel] = entry.consumers;
    }
    return { ...owner, name, channels, consumers };
  });
  const prefixes = new Map<string, string>();
  for (const owner of owners) {
    if ("tablePrefix" in owner && owner.tablePrefix) {
      const other = prefixes.get(owner.tablePrefix);
      if (other) throw new Error(`owners.json: ${other} and ${owner.name} share tablePrefix ${owner.tablePrefix}`);
      prefixes.set(owner.tablePrefix, owner.name);
    }
    if (owner.kind === "core" && !owner.paths.some((glob) => matchesGlob(owner.publicSurface, glob))) {
      throw new Error(`owners.json: ${owner.name}.publicSurface is outside its paths`);
    }
    if (owner.kind === "core") {
      for (const [channel, names] of Object.entries(owner.consumers)) {
        for (const consumer of names) {
          if (consumer === owner.name) throw new Error(`owners.json: ${owner.name}.${channel} names its own core as a consumer`);
          const named = owners.find((o) => o.name === consumer);
          if (!named) {
            throw new Error(`owners.json: ${owner.name}.${channel} names consumer ${consumer}, which is not an owner`);
          }
          // Only an owner that may import the core at all can consume: crosscut and composition, and cores above it.
          if (named.kind === "platform" || named.kind === "presentation") {
            throw new Error(`owners.json: ${owner.name}.${channel} names consumer ${consumer}, a ${named.kind} owner, which can never import a core`);
          }
          if (named.kind === "core" && named.level <= owner.level) {
            throw new Error(`owners.json: ${owner.name}.${channel} names consumer ${consumer}, a core at level ${named.level}, which is not above level ${owner.level} and can never import it`);
          }
        }
      }
    }
    if (owner.kind === "presentation") {
      for (const other of owner.mayImport) {
        if (owners.find((o) => o.name === other)?.kind !== "presentation") {
          throw new Error(`owners.json: ${owner.name}.mayImport names ${other}, which is not a presentation owner`);
        }
      }
    }
  }
  return owners;
}

export function loadRatchet(root: string): RatchetEntry[] {
  return ratchetSchema.parse(readJson(path.join(root, "architecture/ratchet.json")));
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

// ---------------------------------------------------------------- files

const governedRoots = ["src", "widget", "drizzle"];
const skippedDirs = new Set(["widget/dist", "widget/public"]);
const governedExtension = /\.(ts|tsx|css|sql|json)$/;
/** Next compiles these even with allowJs off, and no guardian parses them: the metatest rejects them. */
export const ungovernedScript = /\.(js|jsx|mjs|cjs|mts|cts)$/;

/** Top-level migration files are owned by the owner named in the file name, not by a glob. */
export const migrationFile = /^drizzle\/[^/]+\.sql$/;
export const migrationName = /^drizzle\/\d{4}_([a-z][a-z0-9]*)_[a-z0-9_]+\.sql$/;

export interface Project {
  root: string;
  owners: Owner[];
  ratchet: RatchetEntry[];
  /** Governed files, relative POSIX paths. */
  files: string[];
  /** Every file under the governed roots, placeholders such as .gitkeep included. */
  liveFiles: string[];
  compilerOptions: ts.CompilerOptions;
}

const projects = new Map<string, Project>();

export function loadProject(root: string): Project {
  let project = projects.get(root);
  if (!project) {
    const liveFiles = governedRoots.flatMap((dir) => walk(root, dir)).toSorted();
    project = {
      root,
      owners: loadOwners(root),
      ratchet: loadRatchet(root),
      liveFiles,
      files: liveFiles.filter((file) => governedExtension.test(file)),
      compilerOptions: readCompilerOptions(root),
    };
    projects.set(root, project);
  }
  return project;
}

function walk(root: string, dir: string): string[] {
  const absolute = path.join(root, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || skippedDirs.has(rel) ? [] : walk(root, rel);
    return entry.isFile() ? [rel] : [];
  });
}

function readCompilerOptions(root: string): ts.CompilerOptions {
  const configFile = path.join(root, "tsconfig.json");
  if (!existsSync(configFile)) return { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error) throw new Error(`${configFile}: ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`);
  return ts.parseJsonConfigFileContent(config, ts.sys, root, undefined, configFile).options;
}

/** Minimal glob: `**` spans directories (dotfiles included), `*` stays within one segment. */
export function matchesGlob(file: string, glob: string): boolean {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i] as string;
    if (char === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      source += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") {
      source += "[^/]*";
    } else {
      source += /[\\^$.|?+()[\]{}]/.test(char) ? `\\${char}` : char;
    }
  }
  return new RegExp(`^${source}$`).test(file);
}

/** Every owner that claims the file; the metatest requires exactly one. */
export function ownersOf(project: Project, file: string): Owner[] {
  const byGlob = project.owners.filter((owner) => owner.paths.some((glob) => matchesGlob(file, glob)));
  if (!migrationFile.test(file)) return byGlob;
  const named = project.owners.find((owner) => owner.name === migrationName.exec(file)?.[1]);
  return named ? [named, ...byGlob] : byGlob;
}

export function ownerOf(project: Project, file: string): Owner | undefined {
  const owners = ownersOf(project, file);
  return owners.length === 1 ? owners[0] : undefined;
}

// ---------------------------------------------------------------- sources and imports

const sourceFiles = new Map<string, ts.SourceFile>();

export function sourceFile(project: Project, file: string): ts.SourceFile {
  const absolute = path.join(project.root, file);
  let source = sourceFiles.get(absolute);
  if (!source) {
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    source = ts.createSourceFile(absolute, readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true, kind);
    sourceFiles.set(absolute, source);
  }
  return source;
}

export const isScript = (file: string) => /\.tsx?$/.test(file);

export interface ImportEdge {
  from: string;
  specifier: string;
  line: number;
  /** Project file it resolves to (relative path), or undefined for a package or builtin. */
  to?: string;
  /** Only types cross: `import type`, `import { type x }`, `import("x").T`. */
  typeOnly: boolean;
  /** Value names taken from the module (original names, not local aliases), or "opaque" when they cannot be told: `import * as m`, `export *`, a non-destructured dynamic import or require. */
  names: string[] | "opaque";
  /** The importer passes what it takes on: `export { a } from`, `export * from`, `export * as m from`, or `export { a }` of a name it imported. */
  reExport: boolean;
}

export interface ImportGraph {
  edges: ImportEdge[];
  /** Imports that cannot be checked: non-literal dynamic specifiers and unresolvable local paths. */
  problems: Violation[];
}

const graphs = new WeakMap<Project, ImportGraph>();

export function importGraph(project: Project): ImportGraph {
  const cached = graphs.get(project);
  if (cached) return cached;
  const cache = ts.createModuleResolutionCache(project.root, (name) => name, project.compilerOptions);
  const graph: ImportGraph = { edges: [], problems: [] };
  for (const from of project.files.filter(isScript)) {
    let computed = 0;
    for (const found of findImports(sourceFile(project, from))) {
      if (found.specifier === undefined) {
        // Keyed by occurrence, not by line, so a ratchet entry names one import and survives unrelated edits.
        graph.problems.push({
          guardian: "imports",
          key: `${from}#${++computed} [dynamic-specifier]`,
          message: `${from}:${found.line} import() or require() with a non-literal specifier cannot be checked`,
        });
        continue;
      }
      const resolved = resolveImport(project, cache, found.specifier, from);
      if (resolved === "unresolved") {
        graph.problems.push({
          guardian: "imports",
          key: `${from} -> ${found.specifier} [unresolved]`,
          message: `${from}:${found.line} cannot resolve "${found.specifier}"`,
        });
        continue;
      }
      graph.edges.push({ ...found, specifier: found.specifier, from, to: resolved === "external" ? undefined : resolved });
    }
  }
  graphs.set(project, graph);
  return graph;
}

type FoundImport = Pick<ImportEdge, "line" | "typeOnly" | "names" | "reExport"> & { specifier: string | undefined };

/** The local names or the original names of the elements of an import or export clause; type-only elements do not count. */
const elementNames = (elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[]) =>
  elements.filter((element) => !element.isTypeOnly).map((element) => (element.propertyName ?? element.name).text);

/** `const { a, b: c } = await import("x")` and `const { a } = require("x")`: the destructured names, or "opaque" for anything else. */
function destructuredNames(call: ts.CallExpression): string[] | "opaque" {
  let node: ts.Node = call;
  while (
    ts.isParenthesizedExpression(node.parent) ||
    ts.isAwaitExpression(node.parent) ||
    ts.isAsExpression(node.parent) ||
    ts.isNonNullExpression(node.parent)
  ) {
    node = node.parent;
  }
  const declaration = node.parent;
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer !== node || !ts.isObjectBindingPattern(declaration.name)) {
    return "opaque";
  }
  const names: string[] = [];
  for (const element of declaration.name.elements) {
    const key = element.propertyName ?? element.name;
    if (element.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) return "opaque";
    names.push(key.text);
  }
  return names;
}

/** Static, type-only (including `import("x").T` types), re-exported and dynamic imports, and require() calls. */
function findImports(source: ts.SourceFile): FoundImport[] {
  const found: FoundImport[] = [];
  const add = (
    node: ts.Node,
    specifier: ts.Node | undefined,
    { typeOnly = false, names = "opaque", reExport = false }: { typeOnly?: boolean; names?: string[] | "opaque"; reExport?: boolean },
  ) => {
    const literal = specifier && (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier));
    found.push({
      specifier: literal ? specifier.text : undefined,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      typeOnly,
      names,
      reExport,
    });
  };
  // What each local name of an import is, so `export { a }` of an imported name counts as re-exporting it.
  const imported = new Map<string, { specifier: ts.Expression; name: string | "opaque" }>();
  const localExports: ts.ExportDeclaration[] = [];
  const defaultExports: ts.ExportAssignment[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      // `import x from` takes the default export, which is never a channel.
      const bindings = clause?.namedBindings;
      const names = !bindings ? [] : ts.isNamedImports(bindings) ? elementNames(bindings.elements) : "opaque";
      add(node, node.moduleSpecifier, { typeOnly: clause?.isTypeOnly, names });
      if (bindings && !clause?.isTypeOnly) {
        if (ts.isNamespaceImport(bindings)) imported.set(bindings.name.text, { specifier: node.moduleSpecifier, name: "opaque" });
        else for (const element of bindings.elements) if (!element.isTypeOnly) imported.set(element.name.text, { specifier: node.moduleSpecifier, name: (element.propertyName ?? element.name).text });
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause) ? elementNames(node.exportClause.elements) : "opaque";
      add(node, node.moduleSpecifier, { typeOnly: node.isTypeOnly, names, reExport: true });
    } else if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause) && !node.isTypeOnly) {
      localExports.push(node);
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
      // `export default payout` and `export = payout`
      defaultExports.push(node);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression, { typeOnly: node.isTypeOnly });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node, node.arguments[0], { names: destructuredNames(node) });
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
      add(node, node.arguments[0], { names: destructuredNames(node) });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal, { typeOnly: true, names: [] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const declaration of localExports) {
    for (const element of (declaration.exportClause as ts.NamedExports).elements) {
      const from = element.isTypeOnly ? undefined : imported.get((element.propertyName ?? element.name).text);
      if (from) add(declaration, from.specifier, { names: from.name === "opaque" ? "opaque" : [from.name], reExport: true });
    }
  }
  for (const assignment of defaultExports) {
    const from = imported.get((assignment.expression as ts.Identifier).text);
    if (from) add(assignment, from.specifier, { names: from.name === "opaque" ? "opaque" : [from.name], reExport: true });
  }
  return found;
}

function resolveImport(
  project: Project,
  cache: ts.ModuleResolutionCache,
  specifier: string,
  from: string,
): string | "external" | "unresolved" {
  const containing = path.join(project.root, from);
  const resolved = ts.resolveModuleName(specifier, containing, project.compilerOptions, ts.sys, cache).resolvedModule;
  if (resolved) {
    const file = resolved.resolvedFileName;
    if (resolved.isExternalLibraryImport || file.includes("/node_modules/")) return "external";
    return relative(project, file);
  }
  const candidates = localCandidates(project, specifier, containing);
  if (candidates === undefined) return "external"; // a package the compiler cannot see, e.g. one not installed
  // TypeScript only resolves script and JSON modules; stylesheets and other assets are plain files.
  const asset = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  return asset ? relative(project, asset) : "unresolved";
}

/** Absolute candidates for a relative or `paths`-aliased specifier; undefined for a bare package name. */
function localCandidates(project: Project, specifier: string, containing: string): string[] | undefined {
  if (specifier.startsWith("./") || specifier.startsWith("../") || path.isAbsolute(specifier)) {
    return [path.resolve(path.dirname(containing), specifier)];
  }
  const options = project.compilerOptions;
  const base = (options.pathsBasePath as string | undefined) ?? project.root;
  for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
    const star = pattern.indexOf("*");
    const prefix = star === -1 ? pattern : pattern.slice(0, star);
    const suffix = star === -1 ? "" : pattern.slice(star + 1);
    const matches = star === -1 ? specifier === pattern : specifier.startsWith(prefix) && specifier.endsWith(suffix);
    if (!matches) continue;
    const rest = specifier.slice(prefix.length, specifier.length - suffix.length);
    return targets.map((target) => path.resolve(base, target.replace("*", rest)));
  }
  return undefined;
}

function relative(project: Project, absolute: string): string {
  return path.relative(project.root, absolute).split(path.sep).join("/");
}

// ---------------------------------------------------------------- ratchet

/** Violations that the ratchet does not list as known exceptions. */
export function unratcheted(project: Project, violations: Violation[]): Violation[] {
  return violations.filter(
    (violation) => !project.ratchet.some((entry) => entry.guardian === violation.guardian && entry.key === violation.key),
  );
}