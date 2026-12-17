import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { AddDocumentError } from "../contract";
import { blankPdf } from "../test-kit";
import { childScript, ExtractionError, raiseOomScore, readRoots, runChild, type RunOptions } from "./run";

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

/** A child that tries what a parser exploit would and reports, in the markdown of its answer, how each attempt ended. */
async function attempts(secret: string, written: string, url: string): Promise<Record<string, string>> {
  const body = `
    import { readFileSync, writeFileSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    import { Worker } from "node:worker_threads";
    const codes = {};
    const attempt = async (name, run) => {
      try { await run(); codes[name] = "allowed"; } catch (error) { codes[name] = error.code ?? error.cause?.code ?? error.name; }
    };
    await attempt("read", () => readFileSync(${JSON.stringify(secret)}));
    await attempt("write", () => writeFileSync(${JSON.stringify(written)}, "x"));
    await attempt("spawn", () => spawnSync("true"));
    await attempt("worker", () => new Worker("0", { eval: true }));
    await attempt("network", () => fetch(${JSON.stringify(url)}));
    process.stdout.write(JSON.stringify({ ok: true, kind: "docx", markdown: JSON.stringify(codes), warnings: [] }));
  `;
  const result = await runChild("docx", Buffer.from("x"), { script: script("hostile.mjs", body) });
  return JSON.parse((result as { markdown: string }).markdown) as Record<string, string>;
}

describe("the permissions of the child", () => {
  it("cannot read outside its files, write, start a process or a worker, or reach the network", async () => {
    const elsewhere = mkdtempSync(path.join(tmpdir(), "knowledge-elsewhere-"));
    const secret = path.join(elsewhere, "secret.txt");
    writeFileSync(secret, "do not read");
    let requests = 0;
    const server = createServer((_request, response) => {
      requests++;
      response.end("hello");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const written = path.join(elsewhere, "written.txt");
      const codes = await attempts(secret, written, `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      expect(codes).toEqual({
        read: "ERR_ACCESS_DENIED",
        write: "ERR_ACCESS_DENIED",
        spawn: "ERR_ACCESS_DENIED",
        worker: "ERR_ACCESS_DENIED",
        network: "ERR_ACCESS_DENIED",
      });
      expect(requests).toBe(0);
      expect(readFileSync(secret, "utf8")).toBe("do not read");
    } finally {
      server.closeAllConnections();
      server.close();
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("reads only the directory of the bundle, or the source and the packages", () => {
    expect(readRoots("/app/cli/knowledge-extract.mjs", "/app")).toEqual(["/app/cli"]);
    const roots = readRoots(path.join(process.cwd(), "src/cores/knowledge/internal/extract/child.ts"));
    expect(roots[0]).toBe(path.join(process.cwd(), "src/cores/knowledge/internal"));
    expect(roots[1]).toMatch(/node_modules$/);
    expect(roots).toHaveLength(2);
  });

  it("is made the likeliest victim of the kernel's out-of-memory killer, from the parent", async () => {
    if (process.platform !== "linux") return;
    const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      expect(await raiseOomScore(sleeper.pid as number)).toBe(true);
      expect(readFileSync(`/proc/${sleeper.pid}/oom_score_adj`, "utf8").trim()).toBe("1000");
    } finally {
      const ended = new Promise((resolve) => sleeper.once("close", resolve));
      sleeper.kill("SIGKILL");
      await ended;
    }
    // A process that is gone is not an error.
    expect(await raiseOomScore(sleeper.pid as number)).toBe(false);
  });
});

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

  it("starts the child with the 256 MB old-space heap, so a file that eats memory hits its limit", async () => {
    // The child reports V8's own heap limit instead of exhausting it: a real out-of-memory abort leaves a crash
    // report on hosts with systemd-coredump on every run (#54). Old space plus young space, which V8 derives
    // from the old space: 352 MB on Node 26 for 256, 608 for 512 and gigabytes without the flag. Remeasure on a
    // Node upgrade.
    const probe = script(
      "heap.mjs",
      'import { getHeapStatistics } from "node:v8"; process.stdout.write(JSON.stringify({ ok: true, kind: "docx", markdown: String(getHeapStatistics().heap_size_limit), warnings: [] }));',
    );
    const result = await runChild("docx", Buffer.from("x"), { script: probe });
    const limitMb = Number((result as { markdown: string }).markdown) / 1024 / 1024;
    expect(limitMb).toBeGreaterThanOrEqual(256);
    expect(limitMb).toBeLessThan(384);
  });

  it("reports a child killed by a signal as extraction_failed and stays usable for the next file", async () => {
    // SIGKILL stands in for the kernel's OOM killer and for V8's abort on a full heap, without a core dump.
    const killed = script("killed.mjs", 'process.kill(process.pid, "SIGKILL")');
    expect(await exitOf({ script: killed })).toEqual({ code: null, signal: "SIGKILL", spawnError: null });
    expect(await codeOf({ script: killed })).toBe("extraction_failed");
    expect(await codeOf({ script: script("after.mjs", `process.stdout.write('${ok}')`) })).toBe("no error");
  });

  // Destructive and opt-in: the child really exhausts its heap, and V8 aborts it (SIGABRT), which leaves a
  // crash report wherever systemd-coredump or another core handler runs. KNOWLEDGE_OOM_STRESS=1 to run it.
  it.runIf(process.env.KNOWLEDGE_OOM_STRESS === "1")("kills a child that runs out of memory without taking this process down (KNOWLEDGE_OOM_STRESS=1)", async () => {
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

  it("runs the real child on a PDF of blank pages", async () => {
    const result = await runChild("pdf", blankPdf(2));
    expect(result).toEqual({ ok: true, kind: "pdf", pages: ["", ""] });
  });
});
