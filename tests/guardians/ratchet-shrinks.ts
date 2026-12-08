// Fails when architecture/ratchet.json gains an entry that the base ref does not
// have: the ratchet of known guardian exceptions may only shrink. The metatest
// already rejects stale entries; this rejects new ones, which a single tree cannot see.
//
// Usage: node tests/guardians/ratchet-shrinks.ts <base-ref>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

interface Entry {
  guardian: string;
  key: string;
}

const ratchetPath = "architecture/ratchet.json";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function gitSucceeds(...args: string[]): boolean {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
}

function parse(text: string, source: string): Entry[] {
  const value: unknown = JSON.parse(text);
  const isEntry = (entry: unknown): entry is Entry =>
    typeof entry === "object" &&
    entry !== null &&
    typeof (entry as Entry).guardian === "string" &&
    typeof (entry as Entry).key === "string";
  if (!Array.isArray(value) || !value.every(isEntry)) throw new Error(`${source}: expected an array of { guardian, key, reason }`);
  return value;
}

const base = process.argv[2];
if (!base) {
  console.error("usage: node tests/guardians/ratchet-shrinks.ts <base-ref>");
  process.exit(2);
}

const root = git("rev-parse", "--show-toplevel").trim();
const current = parse(readFileSync(path.join(root, ratchetPath), "utf8"), ratchetPath);

let previous: Entry[] = [];
if (!gitSucceeds("rev-parse", "--verify", "--quiet", `${base}^{commit}`)) {
  // No base to compare with (a first push, or a fetch that failed): only an empty ratchet is provably not growing.
  if (current.length > 0) {
    console.error(`${base} does not exist, so the ${current.length} entries of ${ratchetPath} cannot be checked; failing closed.`);
    process.exit(1);
  }
  console.log(`${base} does not exist and ${ratchetPath} is empty.`);
  process.exit(0);
}
if (gitSucceeds("cat-file", "-e", `${base}:${ratchetPath}`)) {
  previous = parse(git("show", `${base}:${ratchetPath}`), `${base}:${ratchetPath}`);
}

const id = (entry: Entry) => `${entry.guardian}: ${entry.key}`;
const known = new Set(previous.map(id));
const added = current.filter((entry) => !known.has(id(entry)));
if (added.length > 0) {
  console.error(`${ratchetPath} may only shrink; these entries are not in ${base}:`);
  for (const entry of added) console.error(`  - ${id(entry)}`);
  console.error("Fix the violations instead of adding exceptions.");
  process.exit(1);
}
console.log(`${ratchetPath}: ${current.length} entries, none new against ${base}.`);