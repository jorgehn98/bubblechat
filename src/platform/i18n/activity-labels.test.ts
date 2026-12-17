import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditActionLabel,
  auditActionLabels,
  coreLabels,
  eventCores,
  eventLabel,
  eventLabels,
  subjectTypeLabel,
  subjectTypeLabels,
  subjectTypes,
  type Label,
} from "./activity-labels";
import { locales } from "./index";

/**
 * The labels of the activity panel must cover every code the code base records. This test searches src/ for the
 * literals, as text, in two ways that add up:
 * - by shape: an event is an object with a `level` and a literal dotted `code`; a change is an `action` written next
 *   to the import of @/platform/audit; a subject is `{ type: "x", id` of a change or a `subjectType: "x"` of an event;
 * - by name, which also catches a code passed to a wrapper (`note("error", "models.x", …)`) or chosen by a ternary:
 *   any literal `"<core>.<name>"` of a production file whose first part is a core (a folder of src/cores or
 *   src/crosscut) and whose name is lowercase with underscores must be an event or a change, or be in NOT_CODES.
 *
 * What it cannot see: a code or a type built at run time (write its literals out where they are chosen); an event code
 * that is labelled only in the table of change actions (or the reverse), which passes the search by name; an actor
 * kind other than `admin` and `system` written as `{ type, id }`, which would read as a subject type; and an event
 * code with no core in front of it and no `level` next to it.
 */

const srcRoot = path.resolve(import.meta.dirname, "../..");

const CODE = "[a-z][a-z0-9_]*\\.[a-z0-9_.-]+";
const SUBJECT = "[a-z][a-z0-9_.]*";
/**
 * Literals of the form "<core>.<name>" that are not events or changes, so they need no label. Each one says what it is;
 * a new code that looks like this and is not recorded belongs here, with its reason.
 */
const NOT_CODES = new Map([
  ["catalogue.csv", "a file name"],
  ["conversations.invalid_message", "the code of an error class"],
  ["models.missing_api_key", "the code of an error class"],
  ["models.missing_key", "a failure code of the document ingestion, shown by the knowledge screen"],
  ["infra.sync", "the name of a job"],
  ["knowledge.extract", "the name of a job"],
  ["knowledge.ingest", "the name of a job"],
  ["leads.deliver", "the name of a job"],
  ["models.reconcile", "the name of a job"],
]);

const CORE_CODE = /"([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)"/g;

// The actor of an entry is also written `{ type, id }`: its kinds are not subjects.
const ACTOR_KINDS = new Set(["admin", "system"]);

/** The object literal around `index`: from its `{` to the matching `}`. */
function enclosingObject(source: string, index: number): string {
  let depth = 0;
  let start = index;
  while (start > 0) {
    start--;
    if (source[start] === "}") depth++;
    else if (source[start] === "{" && depth-- === 0) break;
  }
  let end = index;
  depth = 0;
  while (end < source.length) {
    if (source[end] === "{") depth++;
    else if (source[end] === "}" && depth-- === 0) break;
    end++;
  }
  return source.slice(start, end + 1);
}

/** Codes of events: a literal `code` in an object that also has a literal `level`. */
export function findEventCodes(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(new RegExp(`\\bcode:\\s*"(${CODE})"`, "g"))) {
    if (/\blevel:\s*"(info|warn|error)"/.test(enclosingObject(source, match.index))) found.push(match[1] as string);
  }
  return found;
}

const recordsAudit = (source: string) => source.includes('"@/platform/audit"');

/** Actions of the change log, in the files that import it: every dotted literal of an `action:` expression. */
export function findAuditActions(source: string): string[] {
  if (!recordsAudit(source)) return [];
  const found: string[] = [];
  for (const expression of source.matchAll(/\baction:\s*([^,}\n]+)/g)) {
    for (const literal of (expression[1] as string).matchAll(new RegExp(`"(${CODE})"`, "g"))) found.push(literal[1] as string);
  }
  return found;
}

/** Types of subject: of the change log's entries (any file: `{ type: "x", id`) and of the events. */
export function findSubjectTypes(source: string): string[] {
  const found = [...source.matchAll(new RegExp(`\\bsubjectType:\\s*"(${SUBJECT})"`, "g"))].map((match) => match[1] as string);
  // Not only the files that import the change log: a wrapper (privacy's auditSubjects) is called with `{ type, id }` from files that do not.
  for (const match of source.matchAll(new RegExp(`\\{\\s*type:\\s*"(${SUBJECT})",\\s*id\\b`, "g"))) {
    if (!ACTOR_KINDS.has(match[1] as string)) found.push(match[1] as string);
  }
  return found;
}

/** The dotted literals of a file whose first part is one of `cores`: candidates for an event or a change. */
export function findCoreCodes(source: string, cores: ReadonlySet<string>): string[] {
  return [...source.matchAll(CORE_CODE)].filter((match) => cores.has(match[1] as string)).map((match) => `${match[1]}.${match[2]}`);
}

interface Catalogue {
  events: Readonly<Record<string, Label>>;
  actions: Readonly<Record<string, Label>>;
  subjects: Readonly<Record<string, Label>>;
}

const complete = (table: Readonly<Record<string, Label>>, key: string) =>
  Object.hasOwn(table, key) && locales.every((locale) => (table[key]?.[locale] ?? "").trim() !== "");

/** What `sources` (file name -> text) records and the catalogue does not label in every language. */
export function missingLabels(sources: ReadonlyMap<string, string>, catalogue: Catalogue, cores: ReadonlySet<string> = new Set()): string[] {
  const missing = new Set<string>();
  for (const [file, source] of sources) {
    // What the shape search found is reported below with its own table; this one adds what it cannot see.
    const byShape = new Set([...findEventCodes(source), ...findAuditActions(source)]);
    for (const code of findCoreCodes(source, cores)) {
      if (byShape.has(code)) continue;
      const labelled = complete(catalogue.events, code) || complete(catalogue.actions, code) || complete(catalogue.subjects, code) || NOT_CODES.has(code);
      if (!labelled) missing.add(`code "${code}" (${file}): add it to eventLabels (an event) or auditActionLabels (a change), or to NOT_CODES in this test if it is neither`);
    }
    const checks: Array<[string, string[], Readonly<Record<string, Label>>, string]> = [
      ["event code", findEventCodes(source), catalogue.events, "eventLabels"],
      ["audit action", findAuditActions(source), catalogue.actions, "auditActionLabels"],
      ["subject type", findSubjectTypes(source), catalogue.subjects, "subjectTypeLabels"],
    ];
    for (const [kind, codes, table, name] of checks) {
      for (const code of codes) if (!complete(table, code)) missing.add(`${kind} "${code}" (${file}): add it to ${name}`);
    }
  }
  return [...missing].toSorted();
}

const skipped = (file: string) =>
  /\.test\.tsx?$|\.int\.ts$|test-kit\.ts$|^app\/dev\/|^platform\/i18n\/activity-labels\.ts$/.test(file) || !/\.tsx?$/.test(file);

/** The cores that own code: the folders of src/cores and src/crosscut. */
const coreNames = new Set(
  ["cores", "crosscut"].flatMap((folder) => readdirSync(path.join(srcRoot, folder), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)),
);

function productionSources(): Map<string, string> {
  const files = readdirSync(srcRoot, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !skipped(file));
  return new Map(files.map((file) => [`src/${file}`, readFileSync(path.join(srcRoot, file), "utf8")]));
}

const catalogue: Catalogue = { events: eventLabels, actions: auditActionLabels, subjects: subjectTypeLabels };

describe("the labels of the activity panel", () => {
  it("cover every event code, change action and type of subject the code base records", () => {
    const sources = productionSources();
    // The search must reach the real call sites, or an empty result would pass for "nothing missing".
    const all = [...sources.values()];
    expect(all.flatMap(findEventCodes)).toContain("models.call_failed");
    expect(all.flatMap(findAuditActions)).toEqual(expect.arrayContaining(["bot.pause", "bot.resume", "privacy.erase"]));
    expect(all.flatMap(findSubjectTypes)).toEqual(expect.arrayContaining(["knowledge_document", "model_call", "instance.settings"]));

    const missing = missingLabels(sources, catalogue, coreNames);
    expect(
      missing,
      `Add a label in every language to src/platform/i18n/activity-labels.ts for:\n${missing.join("\n")}`,
    ).toEqual([]);
  });

  it("fail by name for a code, an action or a subject that has no label, or lacks one language", () => {
    const sources = new Map([
      [
        "src/cores/example/example.ts",
        [
          'import { record } from "@/platform/audit";',
          'await record({ level: "warn", code: "example.unlabelled_event", data: { code: "example.not_an_event" } });',
          'await record(actor, { type: "example_thing", id }, { action: ok ? "example.unlabelled_one" : "example.unlabelled_two" });',
        ].join("\n"),
      ],
    ]);
    expect(missingLabels(sources, catalogue)).toEqual([
      'audit action "example.unlabelled_one" (src/cores/example/example.ts): add it to auditActionLabels',
      'audit action "example.unlabelled_two" (src/cores/example/example.ts): add it to auditActionLabels',
      'event code "example.unlabelled_event" (src/cores/example/example.ts): add it to eventLabels',
      'subject type "example_thing" (src/cores/example/example.ts): add it to subjectTypeLabels',
    ]);

    const oneLanguage = { ...catalogue, events: { "example.unlabelled_event": { es: "Sí", en: " " } } };
    expect(missingLabels(sources, oneLanguage)).toContain(
      'event code "example.unlabelled_event" (src/cores/example/example.ts): add it to eventLabels',
    );
  });

  it("find a code passed to a wrapper or chosen by a ternary, and let the listed non-codes pass", () => {
    const cores = new Set(["models", "leads"]);
    const sources = new Map([
      [
        "src/cores/models/internal/example.ts",
        [
          'await note("error", "models.wrapped_failure", clientId, { code });',
          'const code = level === 100 ? "models.cap_reached" : "models.cap_near";',
          'const fine = "models.missing_api_key"; const job = "leads.deliver"; const file = "catalogue.csv"; const other = "elsewhere.thing";',
          'const hyphen = "models.settle-call"; const text = "models.Capital";',
        ].join("\n"),
      ],
    ]);
    expect(missingLabels(sources, catalogue, cores).map((line) => line.split(" (")[0])).toEqual([
      'code "models.cap_near"',
      'code "models.cap_reached"',
      'code "models.wrapped_failure"',
    ]);
    const labelled = { ...catalogue, events: { ...eventLabels, "models.wrapped_failure": { es: "a", en: "b" } } };
    expect(missingLabels(sources, labelled, cores)).toHaveLength(2);
  });

  it("ignore result codes that are not events, and actions of files that do not record changes", () => {
    expect(findEventCodes('return { ok: false, code: "models.missing_key", permanent: true };')).toEqual([]);
    expect(findEventCodes('record({ level: "info", code: "a.b", data: { step, code: "c.d" } });')).toEqual(["a.b"]);
    expect(findAuditActions('const form = { action: "bot.pause" };')).toEqual([]);
    expect(findSubjectTypes('{ type: "system", id: "access" }')).toEqual([]);
    // A subject written for a wrapper, in a file that does not import the change log.
    expect(findSubjectTypes('await auditSubjects(scope, "privacy.erase", [{ type: "conversation", id, clientId }]);')).toEqual(["conversation"]);
  });

  it("has a name for every core that records events, and both languages for every entry", () => {
    const unnamedCores = Object.keys(eventLabels).filter((code) => !Object.hasOwn(coreLabels, code.slice(0, code.indexOf("."))));
    expect(unnamedCores).toEqual([]);
    const incomplete = [eventLabels, auditActionLabels, subjectTypeLabels, coreLabels].flatMap((table) =>
      Object.keys(table).filter((key) => !complete(table, key)),
    );
    expect(incomplete).toEqual([]);
  });

  it("look labels up by locale, and give null for what has none", () => {
    expect(eventLabel("es", "tools.call_failed")).toBe("Llamada a herramienta fallida");
    expect(eventLabel("en", "tools.call_failed")).toBe("Tool call failed");
    expect(auditActionLabel("en", "bot.pause")).toBe("Bot paused");
    expect(subjectTypeLabel("es", "knowledge_document")).toBe("Documento");
    expect(eventLabel("en", "nobody.knows")).toBeNull();
    // A code taken from a URL or a row must not reach the prototype.
    expect(eventLabel("en", "constructor")).toBeNull();
    expect(auditActionLabel("es", "__proto__")).toBeNull();
  });

  it("offer the cores and the subject types as options, by their labels and in the locale's order", () => {
    expect(eventCores("en").map((core) => core.label)).toEqual([
      "Access",
      "Agent",
      "Alerts",
      "Analytics",
      "Billing",
      "Catalogue",
      "Contacts",
      "Conversations",
      "Infrastructure",
      "Ingest",
      "Knowledge",
      "Models",
      "Privacy",
      "Tools",
    ]);
    expect(eventCores("es")).toContainEqual({ value: "knowledge", label: "Conocimiento" });
    expect(subjectTypes("en")).toContainEqual({ value: "bot", label: "Bot" });
    expect(subjectTypes("es").map((subject) => subject.value)).toHaveLength(Object.keys(subjectTypeLabels).length);
  });
});