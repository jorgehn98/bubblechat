import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import { AddDocumentError } from "../contract";
import { KNOWLEDGE_LIMITS } from "../limits";
import type { ChildResult, ExtractedKind } from "./protocol";

export const EXTRACTION_TIMEOUT_MS = 30_000;
/** The result of 1,000,000 characters is at most about 6 MB of JSON; a child writing more is out of control. */
export const EXTRACTION_MAX_STDOUT_BYTES = 8 * 1024 * 1024;
export const EXTRACTION_MAX_WAITING = 2;
const HEAP_MB = 256;

const resultSchema = z.union([
  z.strictObject({ ok: z.literal(true), kind: z.literal("pdf"), pages: z.array(z.string()).max(KNOWLEDGE_LIMITS.pdfPages) }),
  z.strictObject({
    ok: z.literal(true),
    kind: z.literal("docx"),
    markdown: z.string().max(KNOWLEDGE_LIMITS.extractedChars),
    warnings: z.array(z.enum(["tables_lost", "images_lost"])).max(2),
  }),
  z.strictObject({ ok: z.literal(false), code: z.enum(["encrypted", "too_many_pages", "too_much_text", "extraction_failed"]) }),
]);

// One extraction at a time in the whole instance, first come first served, with a short queue (KNO-D2).
// Next.js may load this module more than once, so the state lives on globalThis.
interface Gate {
  running: boolean;
  waiting: (() => void)[];
}
const GATE_KEY = Symbol.for("bubblechat.knowledge.extraction");

function gate(): Gate {
  const holder = globalThis as { [GATE_KEY]?: Gate };
  holder[GATE_KEY] ??= { running: false, waiting: [] };
  return holder[GATE_KEY];
}

/** Waits for the turn to extract; throws extraction_busy when two others already wait. Release when done. */
async function acquire(): Promise<() => void> {
  const state = gate();
  if (state.running) {
    if (state.waiting.length >= EXTRACTION_MAX_WAITING) throw new AddDocumentError("extraction_busy");
    await new Promise<void>((resolve) => state.waiting.push(resolve));
  } else {
    state.running = true;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = state.waiting.shift();
    if (next) next();
    else state.running = false;
  };
}

/** The image carries the bundle in ./cli; a source checkout (development, tests) runs the source with type stripping. */
export function childScript(cwd: string = process.cwd()): string {
  const bundled = path.join(cwd, "cli", "knowledge-extract.mjs");
  return existsSync(bundled) ? bundled : path.join(cwd, "src", "cores", "knowledge", "internal", "extract", "child.ts");
}

/** How the child ended, for the event log: a broken image (it did not start) reads differently from a hostile PDF (it was killed, it crashed). */
export interface ChildExit {
  code: number | null;
  /** A signal name such as SIGKILL. */
  signal: string | null;
  /** The Node error code when the child could not start at all, such as ENOENT. */
  spawnError: string | null;
}

/** An AddDocumentError that also says how the child ended. Only the event log reads `exit`. */
export class ExtractionError extends AddDocumentError {
  constructor(
    code: ConstructorParameters<typeof AddDocumentError>[0],
    readonly exit: ChildExit,
  ) {
    super(code);
  }
}

export interface RunOptions {
  /** Tests point it at a hostile script. */
  script?: string;
  timeoutMs?: number;
  maxStdoutBytes?: number;
}

/**
 * Runs the extraction child on one PDF or DOCX. The child starts with an empty environment (it never sees
 * the database URL or a key), a 256 MB heap and a deadline, and anything it does wrong (crash, memory,
 * time, output) becomes an AddDocumentError, never a failure of this process.
 */
export async function runChild(kind: ExtractedKind, bytes: Uint8Array, options: RunOptions = {}): Promise<Extract<ChildResult, { ok: true }>> {
  const release = await acquire();
  try {
    const { raw, exit } = await spawnAndRead(kind, bytes, options);
    const parsed = resultSchema.safeParse(raw);
    if (!parsed.success) throw new ExtractionError("extraction_failed", exit);
    if (!parsed.data.ok) throw new ExtractionError(parsed.data.code, exit);
    return parsed.data;
  } finally {
    release();
  }
}

function spawnAndRead(kind: ExtractedKind, bytes: Uint8Array, options: RunOptions): Promise<{ raw: unknown; exit: ChildExit }> {
  const { script = childScript(), timeoutMs = EXTRACTION_TIMEOUT_MS, maxStdoutBytes = EXTRACTION_MAX_STDOUT_BYTES } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, script, kind], {
      env: {} as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failure: "extraction_failed" | "extraction_timeout" | null = null;
    const stop = (code: NonNullable<typeof failure>) => {
      failure ??= code;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => stop("extraction_timeout"), timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxStdoutBytes) stop("extraction_failed");
      else chunks.push(chunk);
    });
    // The child may exit before reading everything (a crash): that is reported by its exit, not by the pipe.
    child.stdin.on("error", () => {});
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const spawnError = typeof error.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(error.code) ? error.code : "unknown";
      reject(new ExtractionError("extraction_failed", { code: null, signal: null, spawnError }));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const exit: ChildExit = { code, signal, spawnError: null };
      if (failure) return reject(new ExtractionError(failure, exit));
      if (code !== 0 || signal !== null) return reject(new ExtractionError("extraction_failed", exit));
      try {
        resolve({ raw: JSON.parse(Buffer.concat(chunks).toString("utf8")), exit });
      } catch {
        reject(new ExtractionError("extraction_failed", exit));
      }
    });
    child.stdin.end(bytes);
  });
}
