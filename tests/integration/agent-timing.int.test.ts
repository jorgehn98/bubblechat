import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { answerWith, admin, freshIp, hang, ORIGIN, seed, startFakeModel, type FakeModel } from "@/app/api/widget/_lib/test-kit";
import { runTurnWith, type Timing } from "@/cores/agent/internal/turn";
import { updateAgentConfig } from "@/cores/bots";
import { settleCallJob } from "@/cores/models";
import { openSession } from "@/cores/conversations";
import { resetLimits } from "@/cores/conversations/internal/limits";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { endDrain } from "@/platform/http";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

// A turn has no time limit of its own (AGT-D4, AGT-D5): it ends when the model does, the visitor goes away or the
// bot's own timeout (BOT-D12) cuts it. What it must never do is hold the session's lock or the connection to the
// model after that, nor lose the lock to a second turn while it still runs. `lockRenewMs` is the one value tests
// shorten, through runTurnWith, which only this test and runTurn reach.
// It lives outside src/ because it imports an internal of the core, which the guardians forbid to every other owner.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 3 });
let fake: FakeModel;

beforeAll(async () => {
  // Before the first getEnv() of this file, which caches what it reads.
  fake = await startFakeModel();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
  registerJob(settleCallJob.name, async () => {}, settleCallJob.options);
  await startSender({ url });
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

afterEach(() => {
  resetLimits();
  // endDrain fires a signal that lives on globalThis for the life of a server; dropping it gives the next test a fresh one.
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("bubblechat.drain")];
});

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

const settlements = (turnId: string) => rows(sql`select data from pgboss.job where name = ${settleCallJob.name} and data->>'turnId' = ${turnId}`);

const patient: Timing = { lockRenewMs: 60_000 };

async function conversation() {
  const seeded = await seed();
  const { token } = await openSession({ ...seeded, language: "en" });
  const turn = (text: string, timing: Timing = patient, signal?: AbortSignal, send: { sendId?: string; attempt?: number } = {}) =>
    runTurnWith({ token, origin: ORIGIN, ip: freshIp(), text, language: "en", signal, ...send }, timing);
  const messages = async () =>
    (
      await rows<{ role: string; text: string; complete: boolean }>(sql`
        select m.role, m.text, m.complete from cnv_messages m join cnv_conversations c on c.id = m.conversation_id
        where c.appearance_id = ${seeded.appearanceId} order by m.id`)
    ).map(({ role, text, complete }) => [role, text, complete]);
  const limits = (patch: Parameters<typeof updateAgentConfig>[2]) => updateAgentConfig(admin, seeded.botId, patch);
  const call = async () => (await rows<{ turn_id: string; outcome: string }>(sql`select turn_id, outcome from mdl_calls where bot_id = ${seeded.botId}`))[0];
  return { turn, messages, limits, call, settlements };
}

/** The turn's stream, or a failure that says what the turn was instead. */
function streamOf(result: Awaited<ReturnType<typeof runTurnWith>>) {
  if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
  return result.stream;
}

describe("a turn with no limit of its own", () => {
  it("waits for a slow model as long as it takes, then closes the stream clean with the whole answer stored", async () => {
    const { turn, messages } = await conversation();
    const slow = hang("Slow ");
    fake.answer = slow.answer;
    const reader = streamOf(await turn("Question")).getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Slow " });
    // Longer than any silence a test would allow if the turn had a default timeout of its own.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    slow.release();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "Slow ", true],
    ]);
  });

  it("does not hold the model call or the lock for a visitor that stays connected without reading: the answer is stored when the model ends", async () => {
    const { turn, messages } = await conversation();
    fake.answer = answerWith(["All ", "there"]);
    const stream = streamOf(await turn("Question"));
    // Nobody reads the stream, which stays open: the answer is stored whole and the lock is free anyway.
    await vi.waitFor(async () => {
      expect(await messages()).toEqual([
        ["user", "Question", true],
        ["assistant", "All there", true],
      ]);
    });
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
    await stream.cancel();
  });
});

describe("the bot's turn timeout", () => {
  it("errors the stream, never closes it cleanly, when the model call times out while the visitor is still reading", async () => {
    const { turn, messages, limits } = await conversation();
    await limits({ turnTimeoutSeconds: 5 });
    const slow = hang("Partial");
    fake.answer = slow.answer;
    const reader = streamOf(await turn("Question")).getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Partial" });
    await expect(reader.read()).rejects.toThrow("answer_incomplete");
    await slow.closed;

    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "Partial", false],
    ]);
    // The lock was released with the answer stored: the next turn is not a 429.
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
  }, 15_000);

  it("fails the turn instead of opening an empty stream when the model call times out before saying anything", async () => {
    const { turn, messages, limits } = await conversation();
    await limits({ turnTimeoutSeconds: 5 });
    let closed!: () => void;
    const upstreamClosed = new Promise<void>((resolve) => (closed = resolve));
    fake.answer = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("close", closed);
      await upstreamClosed;
    };
    expect(await turn("Question")).toEqual({ kind: "failed" });
    // The visitor's message stays, there is no answer, and the lock is free.
    expect(await messages()).toEqual([["user", "Question", true]]);
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
  }, 15_000);
});

describe("a visitor who goes away", () => {
  it("aborts the model call and frees the lock when the request is aborted while the answer streams, keeping what was written as incomplete", async () => {
    const { turn, messages } = await conversation();
    const slow = hang("Written");
    fake.answer = slow.answer;
    const visitor = new AbortController();
    const reader = streamOf(await turn("Question", patient, visitor.signal)).getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Written" });

    visitor.abort();
    // The connection to the model is closed, not left to run until the model ends.
    await slow.closed;
    await vi.waitFor(async () => {
      expect(await messages()).toEqual([
        ["user", "Question", true],
        ["assistant", "Written", false],
      ]);
    });
    await expect(reader.read()).rejects.toThrow("answer_incomplete");
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
  });

  it("aborts the model call and frees the lock when the response stream is cancelled", async () => {
    const { turn, messages } = await conversation();
    const slow = hang("Written");
    fake.answer = slow.answer;
    const stream = streamOf(await turn("Question"));
    const reader = stream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Written" });

    await reader.cancel();
    await slow.closed;
    await vi.waitFor(async () => {
      expect(await messages()).toEqual([
        ["user", "Question", true],
        ["assistant", "Written", false],
      ]);
    });
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
  });

  it("fails the turn, aborts the call and frees the lock when the request is aborted before the model said anything", async () => {
    const { turn, messages } = await conversation();
    let closed!: () => void;
    const upstreamClosed = new Promise<void>((resolve) => (closed = resolve));
    fake.answer = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("close", closed);
      await upstreamClosed;
    };
    const visitor = new AbortController();
    const requests = fake.requests.length;
    const running = turn("Question", patient, visitor.signal);
    await vi.waitFor(() => expect(fake.requests.length).toBeGreaterThan(requests));
    visitor.abort();

    expect(await running).toEqual({ kind: "failed" });
    await upstreamClosed;
    expect(await messages()).toEqual([["user", "Question", true]]);
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next")).kind).toBe("stream");
  });
});

describe("a stop of the server that has waited as long as it will", () => {
  it("cuts a turn still running through the drain signal: the answer so far is stored as incomplete, the call aborted and its settlement queued before the stream errors", async () => {
    const { turn, messages, call } = await conversation();
    const slow = hang("Written");
    fake.answer = slow.answer;
    // The request is still connected: its own signal never fires, only the platform's does.
    const visitor = new AbortController();
    const reader = streamOf(await turn("Question", patient, visitor.signal)).getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Written" });

    endDrain();

    await expect(reader.read()).rejects.toThrow("answer_incomplete");
    await slow.closed;
    // The stream ended after the answer was stored: nothing to wait for once it errors (AGT-D5).
    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "Written", false],
    ]);
    const cut = await call();
    expect(cut?.outcome).toBe("aborted");
    expect(await settlements(cut!.turn_id)).toHaveLength(1);
    expect(visitor.signal.aborted).toBe(false);
  });

  it("fails a turn that starts once the drain ended, before it calls the model", async () => {
    const { turn, messages } = await conversation();
    endDrain();
    const requests = fake.requests.length;
    fake.answer = answerWith(["Never"]);

    expect(await turn("Question")).toEqual({ kind: "failed" });
    expect(fake.requests.length).toBe(requests);
    expect(await messages()).toEqual([["user", "Question", true]]);
  });
});

describe("the session's lock while a turn with no time limit runs", () => {
  const MINUTE = 60_000;

  /** Starts a turn that stays in flight, then lets `minutes` of the limiter's clock go by in two halves, so a renewal falls between them. */
  async function secondTurnAfter(lockRenewMs: number) {
    let clock = Date.UTC(2026, 11, 10, 10, 0, 0);
    resetLimits({ now: () => clock });
    const { turn } = await conversation();
    const slow = hang("Working");
    fake.answer = slow.answer;
    const first = streamOf(await turn("First", { lockRenewMs }));
    const reader = first.getReader();
    await reader.read();

    clock += 4 * MINUTE;
    await new Promise((resolve) => setTimeout(resolve, 200));
    clock += 4 * MINUTE;
    const second = await turn("Second", { lockRenewMs });

    slow.release();
    while (!(await reader.read()).done);
    return second;
  }

  it("keeps the lock past its 5 minutes: a second turn is refused while the first still runs", async () => {
    expect(await secondTurnAfter(50)).toMatchObject({ kind: "rate_limited" });
  });

  it("keeps the lock of a send that waits longer than that for its place in the spend cap: a later attempt does not start beside it", async () => {
    let clock = Date.UTC(2026, 11, 10, 10, 0, 0);
    resetLimits({ now: () => clock });
    const { turn, messages } = await conversation();
    const sendId = "0123456789abcdef0123456789abcdef";
    const attempt = (number: number) => turn("Question", { lockRenewMs: 50 }, undefined, { sendId, attempt: number });
    fake.answer = answerWith(["Once"]);
    const requests = fake.requests.length;
    let first!: ReturnType<typeof attempt>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`lock table mdl_client_accounts in access exclusive mode`);
      first = attempt(1);
      await vi.waitFor(async () => expect(await rows(sql`select 1 from pg_locks where relation = 'mdl_client_accounts'::regclass and not granted`)).toHaveLength(1));
      for (let half = 0; half < 2; half++) {
        clock += 4 * MINUTE;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      // Raced against a pause: without the lock it would wait for the table like the first.
      expect(await Promise.race([attempt(2), new Promise((resolve) => setTimeout(resolve, 2_000, "started"))])).toEqual({ kind: "in_progress" });
    });
    for await (const part of streamOf(await first)) void part;
    expect(fake.requests).toHaveLength(requests + 1);
    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "Once", true],
    ]);
  });

  it("is what makes the difference: a turn that does not renew loses the lock after 5 minutes", async () => {
    expect((await secondTurnAfter(3_600_000)).kind).toBe("stream");
  });
});
