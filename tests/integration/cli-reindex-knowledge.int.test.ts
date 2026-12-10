import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { sql } from "drizzle-orm";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { run } from "@/cli/commands/reindex-knowledge";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { ingestJob } from "@/cores/knowledge";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";
import type * as Jobs from "@/platform/jobs";

// The real queue in send-only mode; the wrapper only lets a test see or break its start.
vi.mock("@/platform/jobs", async (original) => {
  const real = await original<typeof Jobs>();
  return { ...real, startSender: vi.fn<typeof real.startSender>(real.startSender) };
});

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const db = () => getDb();
const OLD_MODEL = "vendor/old-embedding";

let out = "";
let err = "";

beforeAll(async () => {
  await runMigrations(url);
  // As in an instance whose server has already run: the queue's tables exist.
  registerJob(ingestJob.name, async () => {}, ingestJob.options);
  await startSender({ url });
  await stopWorker();
});
afterAll(() => closeDb());
// The reindex takes every document of the instance: each test starts from none.
beforeEach(async () => {
  await db().execute(sql`delete from kno_documents`);
  await db().execute(sql`delete from pgboss.job where name = ${ingestJob.name}`);
  out = "";
  err = "";
  vi.mocked(startSender).mockClear();
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
  vi.spyOn(console, "error").mockImplementation((...args) => void (err += `${args.join(" ")}\n`));
});
afterEach(() => vi.restoreAllMocks());

async function seedBot() {
  const clientId = (await createClient(admin, { name: `Reindex ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId };
}

/** A ready document of one chunk and 4,000 characters, embedded with `model`; written straight to the tables. */
async function document({ clientId, botId }: { clientId: string; botId: string }, name: string, model = OLD_MODEL): Promise<string> {
  const [row] = await db().execute<{ id: string }>(sql`
    insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, status, embedding_model, embedding_dimensions, chunk_count)
    values (${botId}, ${clientId}, ${name}, ${name}, 'text', 4000, 'secret text', 'ready', ${model}, 1536, 1) returning id`);
  const { id } = row as { id: string };
  await db().execute(sql`
    insert into kno_chunks (document_id, bot_id, position, content, search_text, embedding_model, embedding)
    values (${id}, ${botId}, 0, 'secret text', 'secret text', ${model}, array_fill(0.1::real, array[1536])::halfvec(1536))`);
  return id;
}

/** A new version of the document, uploaded and not ready: the reindex leaves the original alone. */
const newVersionOf = (id: string) =>
  db().execute(sql`
    insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, replaces_id)
    select bot_id, client_id, name, name_key, type, characters, text, id from kno_documents where id = ${id}`);

const statuses = async () =>
  Object.fromEntries((await db().execute<{ id: string; status: string }>(sql`select id, status from kno_documents`)).map((row) => [row.id, row.status]));

/** The document ids of the queued ingest jobs, sorted: a document queued twice appears twice. */
const queued = async () =>
  (await db().execute<{ id: string }>(sql`select data->>'documentId' as id from pgboss.job where name = ${ingestJob.name}`)).map((job) => job.id).toSorted();

describe("reindex-knowledge", () => {
  it("without --confirm counts and estimates, writing nothing and starting no queue", async () => {
    const bot = await seedBot();
    const other = await seedBot();
    const ids = [await document(bot, "name-1"), await document(bot, "name-2"), await document(other, "name-3")];
    await document(bot, "name-4", "qwen/qwen3-embedding-8b");
    await newVersionOf(await document(bot, "name-5"));
    const before = await statuses();

    expect(await run([])).toBe(0);
    // Per document (4000 + 6 of the name + 3) characters, four per token.
    expect(out).toBe(
      "reindex-knowledge: documents=3 chunks=3 estimated_tokens=3007 skipped=1\n" +
        "reindex-knowledge: nothing was queued; run it again with --confirm to queue these documents\n",
    );
    out = "";
    expect(await run(["--bot", bot.botId.toUpperCase()])).toBe(0);
    expect(out).toContain("documents=2 chunks=2 estimated_tokens=2005 skipped=1\n");

    expect(await statuses()).toEqual(before);
    expect(before[ids[0] as string]).toBe("ready");
    expect(await queued()).toEqual([]);
    expect(startSender).not.toHaveBeenCalled();
    expect(err).toBe("");
  });

  it("without --confirm and with nothing to reindex says so instead of suggesting --confirm", async () => {
    const bot = await seedBot();
    await document(bot, "name-1", "qwen/qwen3-embedding-8b");

    expect(await run([])).toBe(0);
    expect(out).toBe("reindex-knowledge: documents=0 chunks=0 estimated_tokens=0 skipped=0\nreindex-knowledge: nothing to reindex\n");

    // The only outdated document has a newer version being processed: skipped, so still nothing to queue.
    out = "";
    await newVersionOf(await document(bot, "name-2"));
    expect(await run(["--bot", bot.botId])).toBe(0);
    expect(out).toBe(
      "reindex-knowledge: documents=0 chunks=0 estimated_tokens=0 skipped=1\n" +
        "reindex-knowledge: nothing to reindex; the skipped ones have a newer version processing or failed\n",
    );
  });

  it("with --confirm marks the documents of the bot asked for and sends one job each", async () => {
    const bot = await seedBot();
    const other = await seedBot();
    const ids = [await document(bot, "name-1"), await document(bot, "name-2")];
    const elsewhere = await document(other, "name-3");

    expect(await run(["--bot", bot.botId, "--confirm"])).toBe(0);

    expect(out).toBe("reindex-knowledge: documents=2 queued=2 skipped=0\n");
    expect(err).toBe("");
    expect(await queued()).toEqual(ids.toSorted());
    expect(await statuses()).toEqual({ [ids[0] as string]: "processing", [ids[1] as string]: "processing", [elsewhere]: "ready" });
  });

  it("exits 2 on arguments it refuses, without marking anything or repeating them", async () => {
    const id = await document(await seedBot(), "name-1");
    for (const argv of [["--bot", "someone@example.test", "--confirm"], ["--confirm=yes"], ["--confrim"]]) expect(await run(argv)).toBe(2);
    expect(err).toContain("Usage: reindex-knowledge [--bot <uuid>] [--confirm]");
    expect(err).not.toContain("someone");
    expect(await statuses()).toEqual({ [id]: "ready" });
  });

  it("exits 2, with the code alone and nothing marked, when the queue cannot be started", async () => {
    const id = await document(await seedBot(), "name-1");
    vi.mocked(startSender).mockRejectedValueOnce(Object.assign(new Error("postgres://user:secret@db/app"), { code: "42501" }));

    expect(await run(["--confirm"])).toBe(2);

    expect(err).toBe("reindex-knowledge could not start: 42501\n");
    expect(await statuses()).toEqual({ [id]: "ready" });
  });

  it("exits 1 and points at the sweep when a marked document could not be queued", async () => {
    const id = await document(await seedBot(), "name-1");
    // A queue that never came up: every send is refused.
    vi.mocked(startSender).mockResolvedValueOnce(undefined);

    expect(await run(["--confirm"])).toBe(1);

    expect(out).toBe("reindex-knowledge: documents=1 queued=0 skipped=0\n");
    expect(err).toContain("1 not queued");
    expect(err).toContain("sweep");
    expect(out + err).not.toContain("secret");
    expect(await statuses()).toEqual({ [id]: "processing" });
  });
});

// Two operators, or one who runs it twice: two processes of the bundle the image carries, which also shows
// that the command ends by itself once it has started the queue.
describe("two reindex-knowledge processes at once", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "bubblechat-cli-"));
    await build({ configFile: fileURLToPath(new URL("../../vite.cli.config.ts", import.meta.url)), logLevel: "silent", build: { outDir: dir } });
  }, 60_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const command = () => promisify(execFile)(process.execPath, [join(dir, "reindex-knowledge.mjs"), "--confirm"], { timeout: 45_000 });

  it("queue each document once and both exit 0", { timeout: 60_000 }, async () => {
    const ids: string[] = [];
    for (let index = 0; index < 3; index++) {
      const bot = await seedBot();
      for (let name = 0; name < 4; name++) ids.push(await document(bot, `name-${name}`));
    }
    // execFile rejects on any exit code but 0, and on the timeout.
    const reports = await Promise.all([command(), command()]);

    const totals = reports.map(({ stdout }) => /^reindex-knowledge: documents=(\d+) queued=\1 skipped=0\n$/.exec(stdout)?.[1]);
    expect(totals.reduce((sum, total) => sum + Number(total), 0)).toBe(ids.length);
    expect(await queued()).toEqual(ids.toSorted());
  });
});
