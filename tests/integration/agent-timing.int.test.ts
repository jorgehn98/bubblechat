import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { answerWith, freshIp, hang, ORIGIN, seed, startFakeModel, type FakeModel } from "@/app/api/widget/_lib/test-kit";
import { runTurnWith, type Timing } from "@/cores/agent/internal/turn";
import { openSession } from "@/cores/conversations";
import { closeDb, createDb, runMigrations } from "@/platform/db";

// The time limits of a turn (120 s for the model, 150 s for delivery) are shortened through runTurnWith,
// which only this test and runTurn reach: the public channel of agent has no way to change them.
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
});

afterAll(async () => {
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

async function conversation() {
  const seeded = await seed();
  const { token } = await openSession({ ...seeded, language: "en" });
  const turn = (text: string, timing: Timing) => runTurnWith({ token, origin: ORIGIN, ip: freshIp(), text, language: "en" }, timing);
  const messages = async () =>
    (
      await rows<{ role: string; text: string; complete: boolean }>(sql`
        select m.role, m.text, m.complete from cnv_messages m join cnv_conversations c on c.id = m.conversation_id
        where c.appearance_id = ${seeded.appearanceId} order by m.id`)
    ).map(({ role, text, complete }) => [role, text, complete]);
  return { turn, messages };
}

const patient: Timing = { turnTimeoutMs: 120_000, deliveryDeadlineMs: 150_000, toolTimeoutMs: 10_000 };

describe("a turn that outlives its limits", () => {
  it("errors the stream, never closes it cleanly, when the model call times out while the visitor is still reading", async () => {
    const { turn, messages } = await conversation();
    const slow = hang("Partial");
    fake.answer = slow.answer;
    const result = await turn("Question", { ...patient, turnTimeoutMs: 300 });
    if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
    const reader = result.stream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Partial" });
    await expect(reader.read()).rejects.toThrow("answer_incomplete");
    await slow.closed;

    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "Partial", false],
    ]);
    // The lock was released with the answer stored: the next turn is not a 429.
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next", patient)).kind).toBe("stream");
  });

  it("fails the turn instead of opening an empty stream when the model call times out before saying anything", async () => {
    const { turn, messages } = await conversation();
    let closed!: () => void;
    const upstreamClosed = new Promise<void>((resolve) => (closed = resolve));
    fake.answer = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("close", closed);
      await upstreamClosed;
    };
    expect(await turn("Question", { ...patient, turnTimeoutMs: 300 })).toEqual({ kind: "failed" });
    // The visitor's message stays, there is no answer, and the lock is free.
    expect(await messages()).toEqual([["user", "Question", true]]);
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next", patient)).kind).toBe("stream");
  });

  it("cuts off a visitor that stops reading: the model call is cancelled, the stream errors and the answer is stored as incomplete", async () => {
    const { turn, messages } = await conversation();
    const slow = hang("Unread");
    fake.answer = slow.answer;
    const result = await turn("Question", { ...patient, deliveryDeadlineMs: 300 });
    if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
    // Nobody reads. The model call is cancelled by the deadline, not by the client or the model.
    await slow.closed;
    await vi.waitFor(async () => {
      expect(await messages()).toEqual([
        ["user", "Question", true],
        ["assistant", "Unread", false],
      ]);
    });
    await expect(result.stream.getReader().read()).rejects.toThrow("delivery_deadline");
    fake.answer = answerWith(["Fine"]);
    expect((await turn("Next", patient)).kind).toBe("stream");
  });

  it("does not cut off an answer that was read in time", async () => {
    const { turn, messages } = await conversation();
    fake.answer = answerWith(["All ", "there"]);
    const result = await turn("Question", { ...patient, deliveryDeadlineMs: 300 });
    if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
    let text = "";
    for await (const part of result.stream) text += part;
    expect(text).toBe("All there");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await messages()).toEqual([
      ["user", "Question", true],
      ["assistant", "All there", true],
    ]);
  });
});
