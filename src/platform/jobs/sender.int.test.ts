import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";

import { registerJob, sendJob, startSender, stopWorker } from "./worker";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 1 });
let handled = 0;

beforeAll(async () => {
  await runMigrations(url);
  registerJob(
    "test.sent",
    async () => {
      handled += 1;
    },
    { cron: "0 4 * * *" },
  );
  await startSender({ url });
});
afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await db.$client.end({ timeout: 5 });
});

describe("send-only mode", () => {
  it("queues jobs but neither works nor schedules them", async () => {
    const id = await sendJob("test.sent", { documentId: "doc_1" });
    expect(id).toBeTruthy();

    // Longer than pg-boss's 2-second polling interval: a worker would have fetched it by now.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const [job] = await db.execute<{ state: string; data: unknown }>(
      sql`select state, data from pgboss.job where id = ${id}`,
    );
    expect(job).toEqual({ state: "created", data: { documentId: "doc_1" } });
    expect(handled).toBe(0);

    const schedules = await db.execute(sql`select 1 from pgboss.schedule where name = 'test.sent'`);
    expect(schedules).toHaveLength(0);
  });
});