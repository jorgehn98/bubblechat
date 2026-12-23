import { createHash } from "node:crypto";

import type { McpToolEntry, McpUnsupportedReason } from "./contract";
import { TOOL_LIMITS } from "./limits";

/** What a server's `tools/list` says about one tool, reduced to what the cache reads. */
export interface RemoteTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** JSON with every object's keys sorted, so the same content always has the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .toSorted(([a], [b]) => byName(a, b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** What the admin approves: the text the model reads and the schema it fills in. A change in either is a different tool. */
export const fingerprintOf = (description: string, inputSchema: unknown): string => sha256(canonicalJson({ description, inputSchema }));

/** Nesting of objects and arrays, the root counting as 1 and a scalar as 0; it stops looking past `cap` and answers `cap + 1`. */
export function depthOf(value: unknown, cap: number): number {
  if (value === null || typeof value !== "object") return 0;
  if (cap <= 0) return 1;
  let deepest = 0;
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    deepest = Math.max(deepest, depthOf(item, cap - 1));
    if (deepest > cap - 1) return cap + 1;
  }
  return deepest + 1;
}

// Characters a reader cannot see, or that change what is seen without being seen: controls and format characters
// (zero-width, joiners, bidi controls, the Unicode tag block that hides instructions in plain sight, whole block even
// where unassigned), line and paragraph separators, the variation selectors that can carry a hidden payload (not
// U+FE0F, the emoji presentation one), the combining grapheme joiner and the blank fillers (Hangul, Braille, Halfwidth).
const HIDDEN_SOURCE =
  "[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\u034F\\u115F\\u1160\\u180B-\\u180D\\u2800\\u3164\\uFE00-\\uFE0E\\uFFA0\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}]";
const HIDDEN = new RegExp(HIDDEN_SOURCE, "u");
// In running text a newline, a tab and a carriage return are text (a Windows server writes CRLF).
const HIDDEN_IN_TEXT = new RegExp(`(?![\\n\\t\\r])${HIDDEN_SOURCE}`, "u");
const HIDDEN_IN_TEXT_ALL = new RegExp(HIDDEN_IN_TEXT.source, "gu");

/**
 * Text the admin reads is text the model reads (TOL-D13): no invisible characters, no NUL (jsonb refuses it), no lone
 * surrogate. Line ends are \n, and a run of three or more (blank lines made of nothing or of spaces) is two, so that
 * nothing can be pushed out of sight by scrolling. Then cut at `max` code units without leaving half a pair, and
 * trimmed. Always before the fingerprint.
 */
function clean(text: string, max: number): string {
  const whole = text
    .toWellFormed()
    .replace(HIDDEN_IN_TEXT_ALL, "")
    .replace(/\r\n?/g, "\n")
    // Any whitespace but a line end counts as blank: a wall of no-break or ideographic spaces would hide text too.
    // It only starts where a run of blanks does: starting at each of them would take quadratic time on a long run.
    .replace(/(?<![^\S\n])(?:[^\S\n]*\n){3,}/g, "\n\n");
  return (whole.length > max ? whole.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : whole).trim();
}

/**
 * Text from outside, for the admin to read as it is: without the characters that hide or reorder it (the same list the
 * cache applies to what the model reads), line ends as \n, and well formed. For what a third party sent and was not cached
 * (a test's result, a name in a URL).
 */
export const visibleText = (text: string): string => text.toWellFormed().replace(HIDDEN_IN_TEXT_ALL, "").replace(/\r\n?/g, "\n");

/** A server's own name for a tool must be storable, short and plain: no hidden character, not even a newline. Anything else is left out of the cache. */
export const usableRemoteName = (name: string) => name.length >= 1 && name.length <= 128 && name.isWellFormed() && !HIDDEN.test(name);

/**
 * Whether any string of a JSON value, a key or a value, has an invisible character or a lone surrogate. It walks the
 * values, not the escaped text. The caller has bounded the depth.
 */
function hasHiddenText(value: unknown): boolean {
  if (typeof value === "string") return !value.isWellFormed() || HIDDEN_IN_TEXT.test(value);
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(hasHiddenText);
  return Object.entries(value).some(([key, item]) => hasHiddenText(key) || hasHiddenText(item));
}

/** The name the model sees: `<prefix>_<remote name lowercased, anything outside [a-z0-9_] as _>`, 64 characters at most. */
export const exposedNameOf = (prefix: string, remoteName: string): string =>
  `${prefix}_${remoteName.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`.slice(0, TOOL_LIMITS.maxExposedNameChars);

/** A printable name or version of a server, cut; null when nothing is left. */
export function printable(text: string | undefined, max = 100): string | null {
  const out = clean((text ?? "").replace(/\p{C}/gu, ""), max);
  return out === "" ? null : out;
}

/** The content of one cached tool, before names are compared and options merged. */
export interface ReadTool {
  remoteName: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  fingerprint: string;
  supported: boolean;
  reason?: McpUnsupportedReason;
}

/**
 * One remote tool as the cache keeps it (TOL-D13): the description and title without invisible characters and cut, the
 * schema kept only if its root is an object, no string of it is hidden text and it is within the limits. An unsupported tool keeps `{ type: "object" }` instead of a schema nobody reads.
 */
export function readTool(remote: RemoteTool): ReadTool {
  const title = remote.title === undefined ? undefined : clean(remote.title, 200) || undefined;
  const max = TOOL_LIMITS.descriptionMax;
  const description = clean(remote.description ?? "", max) || clean(remote.title ?? "", max) || remote.name;
  const schema = remote.inputSchema;
  const tooDeep = depthOf(schema, TOOL_LIMITS.maxMcpSchemaDepth) > TOOL_LIMITS.maxMcpSchemaDepth;
  // A schema nested beyond any limit is not walked again: its fingerprint stands for "too deep" and the description.
  const fingerprint = tooDeep ? sha256(canonicalJson({ description, tooDeep })) : fingerprintOf(description, schema);
  let reason: McpUnsupportedReason | undefined;
  // The model reads every string of the schema: one the admin could not see makes it unsupported.
  if (schema["type"] !== "object" || (!tooDeep && hasHiddenText(schema))) reason = "invalid_schema";
  else if (tooDeep || Buffer.byteLength(JSON.stringify(schema)) > TOOL_LIMITS.maxMcpSchemaBytes) reason = "schema_too_large";
  const base = { remoteName: remote.name, ...(title !== undefined && { title }), description, fingerprint };
  return reason ? { ...base, inputSchema: { type: "object" }, supported: false, reason } : { ...base, inputSchema: schema, supported: true };
}

export interface MergeResult {
  tools: McpToolEntry[];
  /** Remote names, for the panel's report only. */
  added: string[];
  changed: string[];
  removed: string[];
  /** Enabled tools the merge disabled: their content changed or they stopped being supported. */
  disabled: number;
}

/**
 * What the cache becomes when a fresh listing arrives (TOL-D13), in remoteName order. `taken` holds the names a tool
 * of this server may not use (built-ins, the bot's webhooks); within the server the first tool in remoteName order
 * keeps a name. New tools arrive off; one that disappears is dropped; one whose fingerprint changed keeps its
 * options and, if it was enabled, is disabled with its old text in `previous`; one that stops being supported is
 * disabled too.
 */
export function mergeTools(previous: readonly McpToolEntry[], listing: readonly ReadTool[], prefix: string, taken: ReadonlySet<string>): MergeResult {
  const before = new Map(previous.map((entry) => [entry.remoteName, entry]));
  const used = new Set<string>();
  const result: MergeResult = { tools: [], added: [], changed: [], removed: [], disabled: 0 };

  for (const read of listing.toSorted((a, b) => byName(a.remoteName, b.remoteName))) {
    const exposedName = exposedNameOf(prefix, read.remoteName);
    const conflict = read.supported && (taken.has(exposedName) || used.has(exposedName));
    const supported = read.supported && !conflict;
    if (supported) used.add(exposedName);
    const content = {
      remoteName: read.remoteName,
      exposedName,
      ...(read.title !== undefined && { title: read.title }),
      description: read.description,
      inputSchema: read.inputSchema,
      fingerprint: read.fingerprint,
      supported,
      ...(!supported && { reason: conflict ? ("name_conflict" as const) : read.reason }),
    };
    const old = before.get(read.remoteName);
    if (!old) {
      result.added.push(read.remoteName);
      result.tools.push({ ...content, enabled: false, personalData: false, recordFields: [] });
      continue;
    }
    const changed = old.fingerprint !== read.fingerprint;
    if (changed) result.changed.push(read.remoteName);
    const disable = old.enabled && (changed || !supported);
    if (disable) result.disabled++;
    const previousText = changed && old.enabled ? { description: old.description, inputSchema: old.inputSchema } : old.previous;
    // Options naming a property the new schema no longer has are dropped.
    const properties = Object.keys((read.inputSchema["properties"] as Record<string, unknown> | undefined) ?? {});
    result.tools.push({
      ...content,
      enabled: old.enabled && !disable,
      personalData: old.personalData,
      recordFields: changed ? old.recordFields.filter((field) => properties.includes(field)) : old.recordFields,
      ...(previousText && { previous: previousText }),
    });
  }
  const kept = new Set(result.tools.map((entry) => entry.remoteName));
  result.removed = previous.filter((entry) => !kept.has(entry.remoteName)).map((entry) => entry.remoteName);
  return result;
}
