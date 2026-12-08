import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import type { IdRecord } from "@/platform/events/codes";

import { beat, workerHealth } from "./heartbeat";
import { pltWorkerHeartbeat } from "./schema";
import { registerJob, sendJob, startWorker, stopWorker } from "./worker";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await db.$client.end({ timeout: 5 });
});

async function waitFor(condition: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Condition not met within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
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

  it("fails when the database cannot be read", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await workerHealth(broken)).toBe("fail");
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
      await broken.$client.end({ timeout: 5 });
    }
  });
});

describe("worker", () => {
  it("beats on start, schedules the heartbeat and runs registered jobs with their ids", { timeout: 60_000 }, async () => {
    await db.update(pltWorkerHeartbeat).set({ beatAt: sql`now() - interval '1 hour'` });
    const received: IdRecord[] = [];
    registerJob("test.echo", async (data) => {
      received.push(data);
    });

    await startWorker({ url, db });
    await waitFor(async () => (await workerHealth(db)) === "ok", 30_000);

    const schedules = await db.execute<{ name: string; cron: string }>(
      sql`select name, cron from pgboss.schedule where name = 'platform.heartbeat'`,
    );
    expect([...schedules]).toEqual([{ name: "platform.heartbeat", cron: "* * * * *" }]);

    await sendJob("test.echo", { documentId: "doc_1", attempt: 1 });
    await waitFor(async () => received.length > 0, 30_000);
    expect(received).toEqual([{ documentId: "doc_1", attempt: 1 }]);
  });
});