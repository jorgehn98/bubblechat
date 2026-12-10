#!/usr/bin/env node
// Measures the catalogue import (CAT-D17) on a throwaway database: the CSV is written to a temporary file, the core
// functions run in a Node process with a capped heap, and each phase reports its time and the peak resident memory
// (RSS) of that process, to be read against the app's container limit (1 GB in docker-compose.yml).
//
//   pnpm exec node scripts/measure-catalogue-import.mjs [--shape short|long|all] [--rows N] [--heap-mb 512] [--phase-minutes 10]
//
// A run is stopped (SIGKILL to its own child) when a phase takes longer than --phase-minutes, and the report says
// which phase it stopped in; every statement of the throwaway database also has a statement_timeout of that length.
//
// Needs the local Postgres of the tests (TEST_DATABASE_URL, default postgres://bubblechat:bubblechat@127.0.0.1:55432/postgres)
// and Linux (it reads /proc). Short rows: 2 columns, within the 20 MB upload limit; long rows: 8 columns, near it.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import postgres from "postgres";
import { build } from "vite";

const log = (text) => process.stdout.write(`${text}\n`);

const { values } = parseArgs({
  options: { shape: { type: "string", default: "all" }, rows: { type: "string" }, "heap-mb": { type: "string", default: "512" }, "phase-minutes": { type: "string", default: "10" } },
});
const phaseMs = Number(values["phase-minutes"]) * 60_000;
const root = fileURLToPath(new URL("..", import.meta.url));
const serverUrl = process.env.TEST_DATABASE_URL ?? "postgres://bubblechat:bubblechat@127.0.0.1:55432/postgres";

const SHAPES = {
  short: { rows: 1_500_000, header: "ref;v", line: (i, v) => `R${String(i).padStart(7, "0")};${v}\r\n` },
  long: {
    rows: 100_000,
    header: "sku;name;description;category;price;stock;brand;notes",
    line: (i, v) =>
      `PRT-${String(i).padStart(6, "0")};tornillo modelo ${i};Pieza ${v} de ejemplo ${"descripcion larga ".repeat(7)};cat-${i % 40};${(i % 997) / 10};${i % 50};marca ${i % 25};-\r\n`,
  },
};

async function writeCsv(path, shape, rows, variant) {
  const out = createWriteStream(path);
  let chunk = `${shape.header}\r\n`;
  for (let i = 0; i < rows; i++) {
    chunk += shape.line(i, variant);
    if (chunk.length > 1 << 20) {
      if (!out.write(chunk)) await once(out, "drain");
      chunk = "";
    }
  }
  out.end(chunk);
  await once(out, "finish");
}

// The bundle lives under node_modules so that it finds the repository's dependencies; the CSV files go to the temporary directory.
const cache = `${root}node_modules/.cache/catalogue-bench`;
await mkdir(cache, { recursive: true });
const directory = await mkdtemp(`${tmpdir()}/catalogue-bench-`);
const database = `bubblechat_bench_${randomBytes(6).toString("hex")}`;
const admin = postgres(serverUrl, { max: 1, onnotice: () => {} });
try {
  await build({
    root,
    logLevel: "warn",
    configFile: false,
    resolve: { alias: { "@": `${root}src` } },
    build: { ssr: true, outDir: `${cache}/bundle`, emptyOutDir: true, target: "node26", minify: false, rolldownOptions: { input: { bench: `${root}scripts/catalogue-import-bench.ts` }, output: { entryFileNames: "[name].mjs" } } },
  });
  await admin.unsafe(`create database "${database}"`);
  await admin.unsafe(`alter database "${database}" set statement_timeout = '${Math.round(phaseMs / 1000)}s'`);
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  for (const [name, shape] of Object.entries(SHAPES)) {
    if (values.shape !== "all" && values.shape !== name) continue;
    const rows = values.rows ? Number(values.rows) : shape.rows;
    const first = `${directory}/${name}.csv`;
    const changed = `${directory}/${name}-changed.csv`;
    await writeCsv(first, shape, rows, "a");
    await writeCsv(changed, shape, rows, "b");
    log(`\n== ${name}: ${rows} rows, heap capped at ${values["heap-mb"]} MB`);
    const child = spawn(process.execPath, [`--max-old-space-size=${values["heap-mb"]}`, "--expose-gc", `${cache}/bundle/bench.mjs`, first, changed, String(rows)], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: url.toString(),
        DATABASE_POOL_MAX: "10",
        BUBBLECHAT_PUBLIC_URL: "http://localhost:3000",
        BUBBLECHAT_SECRET_KEY: randomBytes(32).toString("base64"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
        BETTER_AUTH_URL: "http://localhost:3000",
        ADMIN_EMAIL: "admin@example.test",
        ADMIN_PASSWORD: "admin-password-for-tests",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let last = "before the first phase";
    let stoppedAt;
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stoppedAt = last;
        child.kill("SIGKILL");
      }, phaseMs);
    };
    arm();
    createInterface({ input: child.stdout }).on("line", (line) => {
      log(line);
      try {
        last = `after ${JSON.parse(line).phase}`;
      } catch {
        // Not a phase line.
      }
      arm();
    });
    const [code] = await once(child, "exit");
    clearTimeout(timer);
    if (stoppedAt !== undefined) log(`STOPPED: a phase ran over ${values["phase-minutes"]} minutes, ${stoppedAt}`);
    if (code !== 0) process.exitCode = 1;
  }
} finally {
  await admin.unsafe(`drop database if exists "${database}" with (force)`);
  await admin.end({ timeout: 5 });
  await rm(directory, { recursive: true, force: true });
  await rm(cache, { recursive: true, force: true });
}
