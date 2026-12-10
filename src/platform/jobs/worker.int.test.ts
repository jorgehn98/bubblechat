import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import type { IdRecord } from "@/platform/events/codes";

import { beat, workerHealth } from "./heartbeat";
import { pltWorkerHeartbeat } from "./schema";
import { registerJob, sendJob, startWorker, stopFetching, stopWorker, type JobMeta } from "./worker";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
// A second pg-boss client, standing in for an earlier deploy and for inspecting the queues.
const other = new PgBoss({ connectionString: url, supervise: false, schedule: false });
other.on("error", () => {});

beforeAll(async () => {
  await runMigrations(url);
  await other.start();
});
afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await other.stop({ graceful: false });
  await db.$client.end({ timeout: 5 });
});

async function waitFor(condition: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Condition not met within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
async function jobRow(name: string, id: string) {
  const rows = await db.execute<{ state: string; output: unknown }>(
    sql`select state, output from pgboss.job where name = ${name} and id = ${id}`,
  );
  return rows[0];
}

describe("workerHealth", () => {
  it("is stale without a heartbeat, ok after a beat and stale again after 3 minutes", async () => {
    await db.delete(pltWorkerHeartbeat);
    expect(await workerHealth(db)).toBe("stale");

    await beat(db);
    expect(await workerHealth(db)).toBe("ok");

    await db.update(pltWorkerHeartbeat).set({ beatAt: sql`now() - interval '2 minutes 50 seconds'` });
    expect(await workerHealth(db)).toBe("ok");
    await db.update(pltWorkerHeartbeat).set({ beatAt: sql`now() - interval '3 minutes 10 seconds'` });
    expect(await workerHealth(db)).toBe("stale");
  });

  it("fails when the database cannot be read, logging only a code", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await workerHealth(broken)).toBe("fail");
      expect(logged).toHaveBeenCalledWith("Worker health check failed: 3D000");
    } finally {
      logged.mockRestore();
      await broken.$client.end({ timeout: 5 });
    }
  });
});

describe("worker", () => {
  const received: IdRecord[] = [];
  const metas: JobMeta[] = [];
  let running = 0;
  const slow = { started: false, release: () => {} };
  let together!: () => void;
  const bothRunning = new Promise<void>((resolve) => {
    together = resolve;
  });

  beforeAll(async () => {
    // State left by an earlier deploy: a queue with other options and schedules no job owns now.
    await other.createQueue("test.echo", { retryLimit: 7 });
    await other.schedule("test.echo", "0 0 * * *");
    await other.createQueue("test.retired");
    await other.schedule("test.retired", "0 0 * * *");

    await db.update(pltWorkerHeartbeat).set({ beatAt: sql`now() - interval '1 hour'` });
    registerJob("test.echo", async (data) => {
      received.push(data);
    });
    registerJob(
      "test.fails",
      async () => {
        throw Object.assign(new Error("Failed query: insert ... params: ana@example.com"), { cause: { code: "23505" } });
      },
      { retryLimit: 0 },
    );
    registerJob(
      "test.stately",
      async (_data, meta) => {
        metas.push(meta);
      },
      { policy: "stately", retryLimit: 3 },
    );
    registerJob(
      "test.parallel",
      async () => {
        // Returns only once the other job has started too: with one worker at a time it would never.
        if (++running === 2) together();
        await bothRunning;
      },
      { localConcurrency: 2, retryLimit: 0 },
    );
    registerJob("test.nightly", async () => {}, { cron: "0 2 * * *" });
    registerJob("test.slow", async () => {
      slow.started = true;
      await new Promise<void>((resolve) => (slow.release = resolve));
    });
    await startWorker({ url, db });
  });

  it("beats on start", { timeout: 40_000 }, async () => {
    await waitFor(async () => (await workerHealth(db)) === "ok", 30_000);
    expect(await workerHealth(db)).toBe("ok");
  });

  it("keeps only the schedules of registered cron jobs", async () => {
    const schedules = await db.execute<{ name: string; cron: string }>(
      sql`select name, cron from pgboss.schedule order by name`,
    );
    expect([...schedules]).toEqual([
      { name: "platform.heartbeat", cron: "* * * * *" },
      { name: "test.nightly", cron: "0 2 * * *" },
    ]);
  });

  it("applies the current queue options to an existing queue", async () => {
    expect((await other.getQueue("test.echo"))?.retryLimit).toBe(2);
    expect((await other.getQueue("test.fails"))?.retryLimit).toBe(0);
  });

  it("runs registered jobs with their ids, and with {} when sent without data", { timeout: 40_000 }, async () => {
    await sendJob("test.echo", { documentId: "doc_1", attempt: 1 });
    await other.send("test.echo");
    await waitFor(async () => received.length === 2, 30_000);
    expect(received).toContainEqual({ documentId: "doc_1", attempt: 1 });
    expect(received).toContainEqual({});
  });

  it("creates a stately queue, merges sends for one key and tells the handler its place in the retries", { timeout: 40_000 }, async () => {
    expect((await other.getQueue("test.stately"))?.policy).toBe("stately");
    expect((await other.getQueue("test.echo"))?.policy).toBe("standard");
    const first = await sendJob("test.stately", { leadId: "a" }, { singletonKey: "a", startAfterSeconds: 1 });
    expect(first).toBeTruthy();
    expect(await sendJob("test.stately", { leadId: "a" }, { singletonKey: "a", startAfterSeconds: 1 })).toBeNull();
    expect(await sendJob("test.stately", { leadId: "b" }, { singletonKey: "b", startAfterSeconds: 1 })).toBeTruthy();
    await waitFor(async () => metas.length === 2, 30_000);
    expect(metas).toEqual([
      { retryCount: 0, retryLimit: 3 },
      { retryCount: 0, retryLimit: 3 },
    ]);
  });

  it("runs the jobs of a queue at once when it asks for local concurrency", { timeout: 40_000 }, async () => {
    const ids = [await sendJob("test.parallel", { n: 1 }), await sendJob("test.parallel", { n: 2 })];
    await Promise.race([bothRunning, new Promise((_, reject) => setTimeout(() => reject(new Error("the jobs did not run together")), 30_000))]);
    await waitFor(async () => (await Promise.all(ids.map((id) => jobRow("test.parallel", id ?? "")))).every((row) => row?.state === "completed"), 30_000);
    expect(running).toBe(2);
  });

  it("fails a job with only its code, keeping the message out of logs and job output", { timeout: 40_000 }, async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const id = (await sendJob("test.fails", { documentId: "doc_2" })) ?? "";
      await waitFor(async () => (await jobRow("test.fails", id))?.state === "failed", 30_000);
      const row = await jobRow("test.fails", id);
      expect(JSON.stringify(row?.output)).toContain("Job test.fails failed: 23505");
      expect(JSON.stringify(row?.output)).not.toContain("ana@example.com");
      expect(logged).toHaveBeenCalledWith(`Job test.fails ${id} failed: 23505`);
      expect(JSON.stringify(logged.mock.calls)).not.toContain("ana@example.com");
    } finally {
      logged.mockRestore();
    }
  });

  it("rejects a payload that is not ids only before the handler runs", { timeout: 40_000 }, async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const before = received.length;
      const id = (await other.send("test.echo", { note: "call Ana back" }, { retryLimit: 0 })) ?? "";
      await waitFor(async () => (await jobRow("test.echo", id))?.state === "failed", 30_000);
      expect(received).toHaveLength(before);
      expect(logged).toHaveBeenCalledWith(`Job test.echo ${id} rejected: invalid_payload`);
    } finally {
      logged.mockRestore();
    }
  });

  // Last: nothing is worked after it. What a server does on SIGTERM while it still answers requests.
  it("stops taking jobs and still queues them, letting the one running finish", { timeout: 60_000 }, async () => {
    const busy = (await sendJob("test.slow", { n: 1 })) ?? "";
    await waitFor(async () => slow.started, 30_000);

    const stopped = stopFetching();
    expect(await sendJob("test.echo", { documentId: "doc_during" })).toBeTruthy();
    slow.release();
    await stopped;
    await waitFor(async () => (await jobRow("test.slow", busy))?.state === "completed", 10_000);

    const before = received.length;
    const queued = (await sendJob("test.echo", { documentId: "doc_after" })) ?? "";
    // Longer than the 2 s a worker waits between fetches.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect((await jobRow("test.echo", queued))?.state).toBe("created");
    expect(received).toHaveLength(before);
  });
});