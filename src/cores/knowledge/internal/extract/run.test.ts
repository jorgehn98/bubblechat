import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { AddDocumentError } from "../contract";
import { blankPdf } from "../test-kit";
import { childScript, ExtractionError, runChild, type RunOptions } from "./run";

// Hostile children: scripts that stand in for an extraction that goes wrong, run with the same
// arguments, empty environment and limits as the real one.

const dir = mkdtempSync(path.join(tmpdir(), "knowledge-run-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function script(name: string, body: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, body);
  return file;
}

const ok = '{"ok":true,"kind":"docx","markdown":"hi","warnings":[]}';

async function codeOf(options: RunOptions): Promise<string> {
  try {
    await runChild("docx", Buffer.from("x"), options);
  } catch (error) {
    if (error instanceof AddDocumentError) return error.code;
    throw error;
  }
  return "no error";
}

/** How the child ended, as the event log gets it. */
async function exitOf(options: RunOptions): Promise<unknown> {
  try {
    await runChild("docx", Buffer.from("x"), options);
  } catch (error) {
    if (error instanceof ExtractionError) return error.exit;
    throw error;
  }
  return "no error";
}

describe("runChild", () => {
  it("says how a failed child ended: its exit code, or the signal that killed it", async () => {
    expect(await exitOf({ script: script("exit7.mjs", "process.exit(7)") })).toEqual({ code: 7, signal: null, spawnError: null });
    expect(await exitOf({ script: script("hang.mjs", "setInterval(() => {}, 1000)"), timeoutMs: 300 })).toEqual({ code: null, signal: "SIGKILL", spawnError: null });
    expect(await exitOf({ script: script("refuse.mjs", 'process.stdout.write(\'{"ok":false,"code":"encrypted"}\')') })).toEqual({ code: 0, signal: null, spawnError: null });
  });

  it("starts the source child in a checkout and gives it an empty environment", async () => {
    expect(childScript()).toMatch(/src\/cores\/knowledge\/internal\/extract\/child\.ts$/);
    process.env.KNOWLEDGE_TEST_SECRET = "leak";
    try {
      const echo = script("env.mjs", `const n = Object.keys(process.env).length; process.stdout.write(n === 0 ? '${ok}' : '{"ok":false,"code":"extraction_failed"}')`);
      expect(await codeOf({ script: echo })).toBe("no error");
    } finally {
      delete process.env.KNOWLEDGE_TEST_SECRET;
    }
  });

  it("prefers the bundle of the image when ./cli has one, and falls back to the source otherwise", () => {
    const image = mkdtempSync(path.join(dir, "image-"));
    expect(childScript(image)).toBe(path.join(image, "src/cores/knowledge/internal/extract/child.ts"));
    mkdirSync(path.join(image, "cli"));
    writeFileSync(path.join(image, "cli", "knowledge-extract.mjs"), "");
    expect(childScript(image)).toBe(path.join(image, "cli", "knowledge-extract.mjs"));
  });

  it("reports a child that exits with an error, or exits without a valid result, as extraction_failed", async () => {
    expect(await codeOf({ script: script("exit3.mjs", "process.exit(3)") })).toBe("extraction_failed");
    expect(await codeOf({ script: script("silent.mjs", "") })).toBe("extraction_failed");
    expect(await codeOf({ script: script("junk.mjs", 'process.stdout.write("not json")') })).toBe("extraction_failed");
    expect(await codeOf({ script: script("shape.mjs", 'process.stdout.write(JSON.stringify({ ok: true, kind: "pdf", pages: "no" }))') })).toBe("extraction_failed");
  });

  it("kills a child that runs out of memory without taking this process down", async () => {
    const hog = script("hog.mjs", "const keep = []; for (;;) keep.push(new Array(1_000_000).fill(1));");
    expect(await codeOf({ script: hog })).toBe("extraction_failed");
  }, 60_000);

  it("kills a child that does not finish in time", async () => {
    const started = Date.now();
    expect(await codeOf({ script: script("spin.mjs", "setInterval(() => {}, 1000)"), timeoutMs: 400 })).toBe("extraction_timeout");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("kills a child that writes more than the output cap", async () => {
    const flood = script("flood.mjs", 'process.stdout.write("x".repeat(2_000_000)); setInterval(() => {}, 1000)');
    expect(await codeOf({ script: flood, maxStdoutBytes: 1_000_000 })).toBe("extraction_failed");
  });

  it("returns the parsed result of a child that answers", async () => {
    const result = await runChild("docx", Buffer.from("x"), { script: script("fine.mjs", `process.stdout.write('${ok}')`) });
    expect(result).toEqual({ ok: true, kind: "docx", markdown: "hi", warnings: [] });
  });

  it("runs one extraction at a time, queues two more and refuses a fourth with extraction_busy", async () => {
    const slow = script("slow.mjs", `setTimeout(() => process.stdout.write('${ok}'), 500)`);
    const started = Date.now();
    const outcomes = await Promise.all(Array.from({ length: 4 }, () => codeOf({ script: slow })));
    expect(outcomes.toSorted()).toEqual(["extraction_busy", "no error", "no error", "no error"]);
    // Three ran one after another, not at the same time.
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_400);
    // The line is free again afterwards.
    expect(await codeOf({ script: slow })).toBe("no error");
  }, 30_000);

  it("runs the real child on a PDF of blank pages", async () => {
    const result = await runChild("pdf", blankPdf(2));
    expect(result).toEqual({ ok: true, kind: "pdf", pages: ["", ""] });
  });
});
