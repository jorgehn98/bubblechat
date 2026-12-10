#!/usr/bin/env node
// Measures the resident memory (RSS) of the built standalone server with its job worker, at rest
// after a warm-up: it requests a few representative routes (the login page, the widget bundle, the
// widget API and the source page) so their code is loaded, then idles and samples.
//
//   node --env-file=.env scripts/measure-memory.mjs [--idle-seconds 120] [--limit-mb 400] [--port 3072]
//
// Needs a finished `pnpm build` and `pnpm build:cli` (and `pnpm build:widget`, for the bundle), the
// variables of .env.example (here from .env) and Linux, since it reads /proc. The server migrates the
// database in DATABASE_URL and starts its worker there: point it at a throwaway database.
// Exits 1 when the highest sample of the server and its children exceeds the limit (SC-09).
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "idle-seconds": { type: "string", default: "120" },
    "limit-mb": { type: "string", default: "400" },
    port: { type: "string", default: "3072" },
    "sample-seconds": { type: "string", default: "5" },
  },
});
const idleMs = Number(values["idle-seconds"]) * 1000;
const sampleMs = Number(values["sample-seconds"]) * 1000;
const limitMb = Number(values["limit-mb"]);
const port = Number(values.port);
if (![idleMs, sampleMs, limitMb, port].every((n) => Number.isFinite(n) && n > 0)) fail("Every option must be a positive number.", 2);

const root = fileURLToPath(new URL("..", import.meta.url));
const standalone = `${root}.next/standalone`;
if (!existsSync(`${standalone}/server.js`)) fail(".next/standalone/server.js is missing: run pnpm build first.");

// The standalone server runs from its own directory, where the image also puts the migrations,
// the CLI bundle and the static files (see the Dockerfile); link them in (.next/ is build output).
for (const [target, link] of [["drizzle", "drizzle"], ["dist/cli", "cli"], ["public", "public"], [".next/static", ".next/static"]]) {
  if (!existsSync(`${root}${target}`)) fail(`${target} is missing: run pnpm build and pnpm build:cli first.`);
  if (!existsSync(`${standalone}/${link}`)) symlinkSync(`${root}${target}`, `${standalone}/${link}`);
}

const server = spawn(process.execPath, ["--import", "./cli/client-ip-preload.mjs", "server.js"], {
  env: { ...process.env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1" },
  cwd: standalone,
  stdio: ["ignore", "inherit", "inherit"],
});
let exited = false;
server.once("exit", () => (exited = true));

// Ctrl-C or a kill must not leave the server running on its own.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => void stop().finally(() => process.exit(1)));
}

try {
  await waitHealthy();
  // Any HTTP answer counts (a 403 or a redirect still loads the route); a connection error does not.
  for (const route of ["/login", "/widget.js", "/api/widget/config", "/source"]) {
    await fetch(`http://127.0.0.1:${port}${route}`, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  }
  process.stdout.write(`healthy and warm; idling ${idleMs / 1000} s, sampling every ${sampleMs / 1000} s\n`);
  const samples = [];
  for (const deadline = Date.now() + idleMs; Date.now() < deadline; ) {
    await sleep(Math.min(sampleMs, Math.max(deadline - Date.now(), 0)));
    if (exited) throw new Error("the server exited while idle");
    samples.push(rssMb(server.pid));
  }
  const max = Math.max(...samples);
  const mean = samples.reduce((sum, mb) => sum + mb, 0) / samples.length;
  process.stdout.write(
    `RSS over ${samples.length} samples: min ${Math.min(...samples).toFixed(1)} MB, mean ${mean.toFixed(1)} MB, max ${max.toFixed(1)} MB (limit ${limitMb} MB)\n`,
  );
  process.exitCode = max > limitMb ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await stop();
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/** Stops the server: SIGTERM, then SIGKILL after 10 s. The timer is unref'd so it never keeps this process alive. */
async function stop() {
  if (exited) return;
  server.kill("SIGTERM");
  await Promise.race([new Promise((resolve) => server.once("exit", resolve)), sleep(10_000, undefined, { ref: false })]);
  if (!exited) server.kill("SIGKILL");
}

/** Waits for /healthz to answer 200: the database responds and the worker has beaten. */
async function waitHealthy() {
  for (const deadline = Date.now() + 120_000; Date.now() < deadline; await sleep(1000)) {
    if (exited) throw new Error("the server exited before it was healthy");
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(5000) })).ok) return;
    } catch {
      // not listening yet, or no answer in 5 s
    }
  }
  throw new Error("/healthz did not answer 200 within 120 s");
}

/** RSS in MB of a process plus all its descendants. A sample of 0 means the process could not be read: an error, not a good value. */
function rssMb(pid) {
  const parents = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const status = readStatus(entry);
    if (status) parents.set(Number(entry), { ppid: Number(/^PPid:\s+(\d+)/m.exec(status)?.[1]), status });
  }
  const tree = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [child, { ppid }] of parents) {
      if (!tree.has(ppid) || tree.has(child)) continue;
      tree.add(child);
      grew = true;
    }
  }
  let kb = 0;
  for (const member of tree) kb += Number(/^VmRSS:\s+(\d+) kB/m.exec(parents.get(member)?.status ?? "")?.[1] ?? 0);
  if (kb === 0) throw new Error(`could not read the RSS of process ${pid} in /proc`);
  return kb / 1024;
}

function readStatus(pid) {
  try {
    return readFileSync(`/proc/${pid}/status`, "utf8");
  } catch {
    return undefined; // the process ended meanwhile
  }
}
