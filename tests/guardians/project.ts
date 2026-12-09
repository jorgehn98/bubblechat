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

const ownerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("platform"), paths, tablePrefix: tablePrefix.optional() }),
  z.strictObject({
    kind: z.literal("core"),
    level: z.int().min(0).max(6),
    paths,
    tablePrefix: tablePrefix.optional(),
    publicSurface: z.string().regex(/^src\/cores\/[a-z0-9]+\/index\.ts$/),
    channels: z.array(z.string().min(1)),
  }),
  z.strictObject({ kind: z.literal("crosscut"), paths, tablePrefix: tablePrefix.optional() }),
  z.strictObject({ kind: z.literal("composition"), paths }),
  // Presentation owners import only themselves and the owners listed here.
  z.strictObject({ kind: z.literal("presentation"), paths, mayImport: z.array(ownerName).default([]) }),
]);

export type Owner = z.infer<typeof ownerSchema> & { name: string };

const ownersFileSchema = z.strictObject({ owners: z.record(ownerName, ownerSchema) });

/** Guardians whose violations may be accepted as known debt. Leaks of data or secrets never are. */
export const ratchetableGuardians = ["imports", "tables", "migrations", "surfaces", "model-sdk", "channels"] as const;

const ratchetSchema = z.array(
  z.strictObject({ guardian: z.enum(ratchetableGuardians), key: z.string().min(1), reason: z.string().min(1) }),
);

export type RatchetEntry = z.infer<typeof ratchetSchema>[number];

export function loadOwners(root: string): Owner[] {
  const parsed = ownersFileSchema.parse(readJson(path.join(root, "architecture/owners.json")));
  const owners = Object.entries(parsed.owners).map(([name, owner]) => ({ ...owner, name }));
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

interface FoundImport {
  specifier: string | undefined;
  line: number;
}

/** Static, type-only (including `import("x").T` types), re-exported and dynamic imports, and require() calls. */
function findImports(source: ts.SourceFile): FoundImport[] {
  const found: FoundImport[] = [];
  const add = (node: ts.Node, specifier: ts.Node | undefined) => {
    const literal = specifier && (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier));
    found.push({
      specifier: literal ? specifier.text : undefined,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      add(node, node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node, node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      add(node, node.arguments[0]);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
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