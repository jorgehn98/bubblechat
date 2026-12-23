import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { encrypt } from "@/platform/crypto";
import { closeDb, createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  checkBudget,
  provisionAccount,
  provisionAccountJob,
  provisionClientAccount,
  reconcileAll,
  reconcileAllJob,
  reconcileClient,
  reconcileClientDay,
  reconcileJob,
  reconcileNow,
  setBotSpendCap,
  setClientKeyEnabled,
  setManualKey,
} from "./index";
import { resetBudgetCache } from "./internal/budget-cache";
import { upsertCalls } from "./internal/calls";
import { addDays, utcDay } from "./internal/days";
import { startFakeManagement, type FakeManagement } from "./internal/test-kit";
import { keyAad } from "./internal/transport";
import { mdlCalls, mdlClientAccounts, mdlDailyActuals, mdlReconciledDays } from "./schema";

// The environment is read once, on first use: set it before anything asks for it.
const MANAGEMENT_KEY = "sk-or-v1-management-secret-0123456789abcdef";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
let fake: FakeManagement;

// A fixed clock: "yesterday" is the 19th and the 30-day window starts on 21 May.
const NOW = new Date("2026-06-20T03:00:00Z");
const TODAY = "2026-06-20";
const YESTERDAY = "2026-06-19";
const BEFORE_YESTERDAY = "2026-06-18";
const at = (day: string) => new Date(`${day}T03:00:00Z`);

const logs: unknown[][] = [];

beforeAll(async () => {
  fake = await startFakeManagement();
  Object.assign(process.env, { OPENROUTER_MANAGEMENT_KEY: MANAGEMENT_KEY, OPENROUTER_API_KEY: "sk-or-v1-instance-secret-0123456789abcdef", OPENROUTER_BASE_URL: fake.baseURL });
  await runMigrations(url);
  for (const job of [reconcileAllJob, reconcileJob, provisionAccountJob]) registerJob(job.name, async () => {}, job.options);
  await startSender({ url });
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

beforeEach(() => {
  fake.reset();
  fake.managementKey = MANAGEMENT_KEY;
  resetBudgetCache();
  logs.length = 0;
  // Failures log a code on purpose; the leak test reads what they logged.
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation((...args) => void logs.push(args));
});
afterEach(() => vi.restoreAllMocks());

let counter = 0;
async function account({
  source = "managed" as "managed" | "manual",
  status = "ready" as "ready" | "disabled" | "pending",
  keySetAt = "2026-01-01T10:00:00Z",
  disabledAt = null as string | null,
} = {}) {
  counter += 1;
  const clientId = `cli_rec_${counter}`;
  const key = `sk-or-v1-client-secret-${counter}-0123456789abcdef`;
  const hash = `secret_hash_${counter}`;
  await db.insert(mdlClientAccounts).values({
    clientId,
    source,
    status,
    keyEnc: encrypt(key, keyAad(clientId)),
    keyHash: source === "managed" ? hash : null,
    keySetAt: new Date(keySetAt),
    disabledAt: disabledAt === null ? null : new Date(disabledAt),
  });
  return { clientId, key, hash };
}

async function seedCall(
  clientId: string,
  day: string,
  costUsd: string | null,
  options: Partial<Pick<typeof mdlCalls.$inferInsert, "keyMode" | "purpose" | "outcome" | "costState" | "botId" | "at">> = {},
) {
  const turnId = randomUUID();
  await db.insert(mdlCalls).values({
    turnId,
    step: 0,
    at: new Date(`${day}T12:00:00Z`),
    clientId,
    botId: `bot_of_${clientId}`,
    purpose: "chat",
    keyMode: "client",
    modelRequested: "openai/gpt-x",
    outcome: "completed",
    costState: costUsd === null ? "pending" : "known",
    costUsd,
    ...options,
  });
  return turnId;
}

const callOf = async (turnId: string) => (await db.select().from(mdlCalls).where(eq(mdlCalls.turnId, turnId)))[0];

const activity = (day: string, model: string, usage: number, endpoint = "ep_1") => ({
  date: day,
  model,
  model_permaslug: `${model}-2026`,
  endpoint_id: endpoint,
  provider_name: "Fake",
  usage,
  byok_usage_inference: 0,
  requests: 2,
  prompt_tokens: 10,
  completion_tokens: 20,
  reasoning_tokens: 0,
  cached_tokens: 0,
});

const dayOf = async (clientId: string, day: string) =>
  (await db.select().from(mdlReconciledDays).where(and(eq(mdlReconciledDays.clientId, clientId), eq(mdlReconciledDays.day, day))))[0];

const actualsOf = async (clientId: string, day: string) =>
  (
    await db
      .select()
      .from(mdlDailyActuals)
      .where(and(eq(mdlDailyActuals.clientId, clientId), eq(mdlDailyActuals.day, day)))
      .orderBy(asc(mdlDailyActuals.model))
  ).map(({ model, usageUsd, requests, promptTokens, completionTokens }) => ({ model, usageUsd, requests, promptTokens, completionTokens }));

const eventsOf = async (clientId: string) =>
  (await listEvents({ clientId, codePrefix: "models", limit: 100 }, db)).items
    .map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }))
    .toReversed();

const codesOf = async (clientId: string) => (await eventsOf(clientId)).map((event) => event.code);

const askedDays = () => fake.to("GET /activity").map((request) => request.query.date);

const marker = (clientId: string, day: string, cumulative: string, readAt = new Date()) =>
  db.insert(mdlReconciledDays).values({ clientId, day, source: "key_usage", status: "open", cumulativeStartUsd: cumulative, cumulativeAt: readAt });

describe("reconciliation of a managed account", () => {
  it("adds up /activity by model, keeps the estimate of the calls it covers and closes their pending ones", async () => {
    const { clientId, hash } = await account();
    await seedCall(clientId, YESTERDAY, "0.01");
    await seedCall(clientId, YESTERDAY, "0.02", { purpose: "embedding" });
    await seedCall(clientId, YESTERDAY, "0.5", { keyMode: "instance" });
    const pending = await seedCall(clientId, YESTERDAY, null);
    const instancePending = await seedCall(clientId, YESTERDAY, null, { keyMode: "instance" });
    fake.setActivity(hash, YESTERDAY, [
      activity(YESTERDAY, "openai/gpt-x", 0.015),
      activity(YESTERDAY, "openai/gpt-x", 1e-7, "ep_2"),
      activity(YESTERDAY, "qwen/embedding", 0.2),
    ]);

    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "ok" });

    expect(fake.to("GET /activity")).toMatchObject([{ authorization: `Bearer ${MANAGEMENT_KEY}`, query: { date: YESTERDAY, api_key_hash: hash } }]);
    const actuals = [
      { model: "openai/gpt-x", usageUsd: "0.015000100000", requests: 4, promptTokens: 20, completionTokens: 40 },
      { model: "qwen/embedding", usageUsd: "0.200000000000", requests: 2, promptTokens: 10, completionTokens: 20 },
    ];
    expect(await actualsOf(clientId, YESTERDAY)).toEqual(actuals);
    const written = { source: "activity", status: "ok", estimateUsd: "0.030000000000", actualUsd: "0.215000100000", errorCode: null, alertedAt: null };
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject(written);
    expect(await callOf(pending)).toMatchObject({ costState: "unavailable", errorCode: "superseded_by_activity" });
    expect(await callOf(instancePending)).toMatchObject({ costState: "pending", errorCode: null });

    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "ok" });
    expect(await actualsOf(clientId, YESTERDAY)).toEqual(actuals);
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject(written);
    // 0.185 USD away: more than 10 % but not more than 0.50 USD.
    expect(await eventsOf(clientId)).toEqual([]);
  });

  it("leaves embeddings out of the real figure when /activity does not report them", async () => {
    const { clientId, hash } = await account();
    await seedCall(clientId, YESTERDAY, "0.1");
    await seedCall(clientId, YESTERDAY, "0.4", { purpose: "embedding" });
    const chat = await seedCall(clientId, YESTERDAY, null);
    const embedding = await seedCall(clientId, YESTERDAY, null, { purpose: "embedding" });
    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 0.1)]);

    await reconcileClientDay(clientId, YESTERDAY, { now: NOW, includesEmbeddings: false });

    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ estimateUsd: "0.100000000000", actualUsd: "0.100000000000" });
    expect(await callOf(chat)).toMatchObject({ costState: "unavailable" });
    expect(await callOf(embedding)).toMatchObject({ costState: "pending" });
  });

  it("covers reranks with the real figure by default, and leaves them out when /activity does not report them (MDL-D28)", async () => {
    const covered = await account();
    const left = await account();
    for (const { clientId, hash } of [covered, left]) {
      await seedCall(clientId, YESTERDAY, "0.1");
      await seedCall(clientId, YESTERDAY, "0.3", { purpose: "rerank" });
      fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 0.1), activity(YESTERDAY, "cohere/rerank-4-fast", 0.3)]);
    }
    const pendingCovered = await seedCall(covered.clientId, YESTERDAY, null, { purpose: "rerank" });
    const pendingLeft = await seedCall(left.clientId, YESTERDAY, null, { purpose: "rerank" });

    await reconcileClientDay(covered.clientId, YESTERDAY, { now: NOW });
    await reconcileClientDay(left.clientId, YESTERDAY, { now: NOW, includesRerank: false });

    expect(await dayOf(covered.clientId, YESTERDAY)).toMatchObject({ estimateUsd: "0.400000000000", actualUsd: "0.400000000000" });
    expect(await callOf(pendingCovered)).toMatchObject({ costState: "unavailable", errorCode: "superseded_by_activity" });
    // Not covered: the estimate only counts the chat, and the rerank keeps its own estimate and its pending cost.
    expect(await dayOf(left.clientId, YESTERDAY)).toMatchObject({ estimateUsd: "0.100000000000" });
    expect(await callOf(pendingLeft)).toMatchObject({ costState: "pending" });
  });

  it("recovers the last 30 complete days and no more, then only repeats the last two", async () => {
    const { clientId } = await account();

    await reconcileClient({ clientId }, { now: NOW });
    expect(askedDays()).toEqual(Array.from({ length: 30 }, (_, index) => addDays("2026-05-21", index)));
    expect(await dayOf(clientId, "2026-05-21")).toMatchObject({ status: "ok", actualUsd: "0.000000000000" });
    expect(await dayOf(clientId, "2026-05-20")).toBeUndefined();

    fake.requests.length = 0;
    await reconcileClient({ clientId }, { now: NOW });
    expect(askedDays()).toEqual([BEFORE_YESTERDAY, YESTERDAY]);

    fake.requests.length = 0;
    expect(await reconcileClientDay(clientId, "2026-05-20", { now: NOW })).toEqual({ status: "skipped", code: "out_of_window" });
    expect(await reconcileClientDay(clientId, TODAY, { now: NOW })).toEqual({ status: "skipped", code: "out_of_window" });
    expect(fake.requests).toEqual([]);
  });

  it("never asks about days before the current key, or about a client without a usable one", async () => {
    const fresh = await account({ keySetAt: "2026-06-18T23:00:00Z" });
    expect(await reconcileClientDay(fresh.clientId, "2026-06-17", { now: NOW })).toEqual({ status: "skipped", code: "before_key" });
    await reconcileClient({ clientId: fresh.clientId }, { now: NOW });
    expect(askedDays()).toEqual([BEFORE_YESTERDAY, YESTERDAY]);

    fake.requests.length = 0;
    const pending = await account({ status: "pending" });
    for (const clientId of [pending.clientId, "cli_rec_instance"]) {
      expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "skipped", code: "no_account" });
      await reconcileClient({ clientId }, { now: NOW });
    }
    expect(fake.requests).toEqual([]);

    // A disabled key was still paying on the days before.
    const disabled = await account({ status: "disabled" });
    expect(await reconcileClientDay(disabled.clientId, YESTERDAY, { now: NOW })).toEqual({ status: "ok" });
  });

  it("records one event for a failed day, asks the job to retry, and clears it when it works", async () => {
    const { clientId, hash } = await account();
    fake.answer("GET /activity", { status: 500 }, 2);

    for (let run = 0; run < 2; run++) {
      await expect(reconcileClient({ clientId, day: YESTERDAY }, { now: NOW })).rejects.toMatchObject({ message: "http_500" });
    }
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "failed", errorCode: "http_500", actualUsd: null, alertedAt: NOW });
    expect(await eventsOf(clientId)).toEqual([
      { level: "warn", code: "models.reconcile_failed", subjectType: "client", subjectId: clientId, data: { day: YESTERDAY, code: "http_500" } },
    ]);

    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 0.2)]);
    await reconcileClient({ clientId, day: YESTERDAY }, { now: NOW });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "ok", errorCode: null, alertedAt: null, actualUsd: "0.200000000000" });
  });

  it("keeps a real figure when reading it again fails", async () => {
    const { clientId, hash } = await account();
    fake.setActivity(hash, BEFORE_YESTERDAY, [activity(BEFORE_YESTERDAY, "openai/gpt-x", 0.3)]);
    await reconcileClientDay(clientId, BEFORE_YESTERDAY, { now: NOW });
    const figure = await dayOf(clientId, BEFORE_YESTERDAY);

    fake.answer("GET /activity", { status: 503 });
    expect(await reconcileClientDay(clientId, BEFORE_YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "http_503" });

    expect(await dayOf(clientId, BEFORE_YESTERDAY)).toEqual(figure);
    expect(await actualsOf(clientId, BEFORE_YESTERDAY)).toHaveLength(1);
    expect(await eventsOf(clientId)).toEqual([]);
  });

  it("never takes an empty /activity over known costs for a real zero", async () => {
    const { clientId, hash } = await account();
    await seedCall(clientId, YESTERDAY, "0.2");
    const pending = await seedCall(clientId, YESTERDAY, null);

    // Not worth a retry within the job: the daily run reads a failed day again.
    await reconcileClient({ clientId, day: YESTERDAY }, { now: NOW });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "failed", errorCode: "empty_activity", actualUsd: null });
    expect(await callOf(pending)).toMatchObject({ costState: "pending" });

    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 0.25)]);
    await reconcileClientDay(clientId, YESTERDAY, { now: NOW });
    fake.setActivity(hash, YESTERDAY, []);
    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "empty_activity" });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "ok", actualUsd: "0.250000000000" });
    expect(await actualsOf(clientId, YESTERDAY)).toHaveLength(1);
  });

  it("never lets an empty /activity replace a figure, though no call of the day has a known cost", async () => {
    const { clientId, hash } = await account();
    await seedCall(clientId, YESTERDAY, null, { costState: "unavailable" });
    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 5)]);
    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "ok" });
    const figure = await dayOf(clientId, YESTERDAY);
    const events = await eventsOf(clientId);

    fake.setActivity(hash, YESTERDAY, []);
    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "empty_activity" });
    expect(await dayOf(clientId, YESTERDAY)).toEqual(figure);
    expect(await actualsOf(clientId, YESTERDAY)).toHaveLength(1);
    expect(await eventsOf(clientId)).toEqual(events);
    expect(JSON.stringify(logs)).toContain("empty_activity");
  });

  it("accepts the day written with a time", async () => {
    const { clientId, hash } = await account();
    const row = activity(YESTERDAY, "openai/gpt-x", 0.1);
    fake.setActivity(hash, YESTERDAY, [{ ...row, date: `${YESTERDAY} 00:00:00` }, { ...row, date: `${YESTERDAY}T00:00:00.000Z` }]);

    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "ok" });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ actualUsd: "0.200000000000" });
  });

  it("refuses an answer about another day or with an impossible amount, and does not retry a refused key", async () => {
    const { clientId, hash } = await account();
    const good = activity(YESTERDAY, "openai/gpt-x", 1);
    for (const row of [{ ...good, date: BEFORE_YESTERDAY }, { ...good, date: `${BEFORE_YESTERDAY}T00:00:00Z` }, { ...good, date: `${YESTERDAY}junk` }, { ...good, usage: -1 }, { ...good, usage: 1_000_000 }, { ...good, usage: undefined }]) {
      fake.setActivity(hash, YESTERDAY, [good, row]);
      expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "invalid_response" });
    }
    expect(await actualsOf(clientId, YESTERDAY)).toEqual([]);

    fake.managementKey = "another";
    await reconcileClient({ clientId, day: YESTERDAY }, { now: NOW });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "failed", errorCode: "http_401" });
  });

  it("records a large deviation once, when the day becomes real", async () => {
    const { clientId, hash } = await account();
    await seedCall(clientId, YESTERDAY, "2");
    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 2.75)]);

    await reconcileClientDay(clientId, YESTERDAY, { now: NOW });
    await reconcileClientDay(clientId, YESTERDAY, { now: NOW });

    expect(await eventsOf(clientId)).toEqual([
      {
        level: "info",
        code: "models.reconcile_drift",
        subjectType: "client",
        subjectId: clientId,
        data: { day: YESTERDAY, estimateUsd: "2.000000000000", actualUsd: "2.750000000000" },
      },
    ]);

    // 0.60 USD over 10 USD is above the amount but not above 10 %.
    const close = await account();
    await seedCall(close.clientId, YESTERDAY, "10");
    fake.setActivity(close.hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 10.6)]);
    await reconcileClientDay(close.clientId, YESTERDAY, { now: NOW });
    expect(await eventsOf(close.clientId)).toEqual([]);
  });

  it("orders two reconciliations of the same day, leaving one figure and one event", async () => {
    const { clientId, hash } = await account();
    fake.setActivity(hash, YESTERDAY, [activity(YESTERDAY, "openai/gpt-x", 1.5), activity(YESTERDAY, "openai/gpt-y", 0.5)]);
    // The row exists, so only its lock orders the two writes; both are reading OpenRouter before either does.
    await db.insert(mdlReconciledDays).values({ clientId, day: YESTERDAY, source: "activity", status: "open" });
    let waiting = 0;
    const { promise: both, resolve: release } = Promise.withResolvers<void>();
    fake.before("GET /activity", () => {
      if (++waiting === 2) release();
      return both;
    });

    const results = await Promise.all([1, 2].map(() => reconcileClientDay(clientId, YESTERDAY, { now: NOW })));

    expect(results).toEqual([{ status: "ok" }, { status: "ok" }]);
    expect((await actualsOf(clientId, YESTERDAY)).map((row) => row.usageUsd)).toEqual(["1.500000000000", "0.500000000000"]);
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ actualUsd: "2.000000000000" });
    expect(await codesOf(clientId)).toEqual(["models.reconcile_drift"]);
  });

  it("never lets a reading that started earlier overwrite a newer one", async () => {
    const { clientId } = await account();
    const arrived = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let requests = 0;
    // The first request is held until the second one has been answered and written.
    fake.before("GET /activity", () => {
      if (++requests > 1) return;
      arrived.resolve();
      return gate.promise;
    });
    let answers = 0;
    fake.answer("GET /activity", () => ({ status: 200, body: { data: [activity(YESTERDAY, "openai/gpt-x", ++answers === 1 ? 2 : 1)] } }));

    const older = reconcileClientDay(clientId, YESTERDAY, { now: NOW });
    await arrived.promise;
    await reconcileClientDay(clientId, YESTERDAY, { now: NOW });
    gate.resolve();

    expect(await older).toEqual({ status: "ok" });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ actualUsd: "2.000000000000" });
    expect((await actualsOf(clientId, YESTERDAY)).map((row) => row.usageUsd)).toEqual(["2.000000000000"]);
  });

  it("raises an error once for a day still unreconciled after 20 days", async () => {
    const { clientId } = await account();
    const day = "2026-06-01";
    fake.answer("GET /activity", { status: 400 });

    for (const today of ["2026-06-02", "2026-06-20", "2026-06-21", "2026-06-21", "2026-06-22"]) {
      await reconcileClient({ clientId, day }, { now: at(today) });
    }

    expect(await eventsOf(clientId)).toEqual([
      { level: "warn", code: "models.reconcile_failed", subjectType: "client", subjectId: clientId, data: { day, code: "http_400" } },
      { level: "error", code: "models.reconcile_stale", subjectType: "client", subjectId: clientId, data: { day } },
    ]);
  });
});

const manual = (keySetAt?: string) => account({ source: "manual", keySetAt });

/** Stores a key behind the back of `setManualKey`. */
const store = (clientId: string, key: string) => db.update(mdlClientAccounts).set({ keyEnc: encrypt(key, keyAad(clientId)) }).where(eq(mdlClientAccounts.clientId, clientId));

describe("a day that first fails when it is already old", () => {
  it("is an error at once, and only once", async () => {
    const { clientId } = await account();
    fake.answer("GET /activity", { status: 400 });

    for (let run = 0; run < 2; run++) await reconcileClient({ clientId, day: "2026-05-31" }, { now: NOW });

    expect(await eventsOf(clientId)).toEqual([
      { level: "error", code: "models.reconcile_stale", subjectType: "client", subjectId: clientId, data: { day: "2026-05-31" } },
    ]);
  });
});

describe("reconciliation of a pasted key", () => {
  it("takes the total at the start of each day and subtracts consecutive ones", async () => {
    const { clientId, key } = await manual("2026-06-18T01:00:00Z");
    fake.setKeyUsage(key, { usage: 10.5, usageDaily: 0.5 });
    await reconcileClient({ clientId }, { now: at(YESTERDAY) });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ source: "key_usage", status: "open", cumulativeStartUsd: "10.000000000000" });

    fake.requests.length = 0;
    fake.setKeyUsage(key, { usage: 12.75, usageDaily: 0.25 });
    await reconcileClient({ clientId }, { now: NOW });

    expect(fake.requests).toMatchObject([{ method: "GET", path: "/key", authorization: `Bearer ${key}` }]);
    expect(await dayOf(clientId, TODAY)).toMatchObject({ status: "open", cumulativeStartUsd: "12.500000000000" });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "ok", actualUsd: "2.500000000000", cumulativeStartUsd: "10.000000000000" });
    expect(await actualsOf(clientId, YESTERDAY)).toEqual([{ model: "*", usageUsd: "2.500000000000", requests: null, promptTokens: null, completionTokens: null }]);
  });

  it("covers its embeddings whatever /activity does: a key's total holds everything", async () => {
    const { clientId, key } = await manual();
    await seedCall(clientId, YESTERDAY, "0.1");
    await seedCall(clientId, YESTERDAY, "0.4", { purpose: "embedding" });
    const pending = await seedCall(clientId, YESTERDAY, null, { purpose: "embedding" });
    await marker(clientId, YESTERDAY, "1");
    fake.setKeyUsage(key, { usage: 2, usageDaily: 0.5 });

    await reconcileClientDay(clientId, YESTERDAY, { now: NOW, includesEmbeddings: false });

    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ estimateUsd: "0.500000000000", actualUsd: "0.500000000000" });
    expect(await callOf(pending)).toMatchObject({ costState: "unavailable", errorCode: "superseded_by_activity" });
  });

  it("fails a day without its markers, once", async () => {
    const { clientId, key } = await manual("2026-06-17T01:00:00Z");
    await marker(clientId, BEFORE_YESTERDAY, "1");
    fake.setKeyUsage(key, { usage: 5, usageDaily: 1 });

    await reconcileClient({ clientId }, { now: NOW });
    await reconcileClient({ clientId }, { now: NOW });

    for (const day of [BEFORE_YESTERDAY, YESTERDAY]) expect(await dayOf(clientId, day)).toMatchObject({ status: "failed", errorCode: "no_marker" });
    expect(await codesOf(clientId)).toEqual(["models.reconcile_failed", "models.reconcile_failed"]);
  });

  it("never reconciles the day the key was pasted, and takes no marker on it", async () => {
    const { clientId, key } = await manual("2026-06-01T01:00:00Z");
    fake.setKeyUsage(key, { usage: 5, usageDaily: 1 });
    await reconcileClient({ clientId }, { now: at("2026-06-01") });
    expect(fake.requests).toEqual([]);
    expect(await dayOf(clientId, "2026-06-01")).toBeUndefined();

    // Not even with both of its markers: the total of that day holds what the key spent before it was pasted.
    await marker(clientId, "2026-06-01", "1");
    await marker(clientId, "2026-06-02", "3");
    expect(await reconcileClientDay(clientId, "2026-06-01", { now: at("2026-06-02") })).toEqual({ status: "skipped", code: "key_day" });
    // Twenty days later, the age at which any other unreconciled day is an error.
    await reconcileClient({ clientId, day: "2026-06-01" }, { now: at("2026-06-21") });

    expect(await dayOf(clientId, "2026-06-01")).toMatchObject({ status: "open", actualUsd: null, alertedAt: null });
    expect(await actualsOf(clientId, "2026-06-01")).toEqual([]);
    expect(await eventsOf(clientId)).toEqual([]);
  });

  it("skips the days before the key's first marker, which nobody could have taken", async () => {
    // As after the migration: the key is days old and no marker was ever read.
    const { clientId, key } = await manual("2026-06-10T01:00:00Z");
    fake.setKeyUsage(key, { usage: 5, usageDaily: 1 });

    await reconcileClient({ clientId }, { now: NOW });

    expect(await reconcileClientDay(clientId, YESTERDAY, { now: NOW })).toEqual({ status: "skipped", code: "no_marker_history" });
    expect(await dayOf(clientId, YESTERDAY)).toBeUndefined();
    expect(await eventsOf(clientId)).toEqual([]);
  });

  it("raises no stale error for days an earlier key paid", async () => {
    const { clientId, key } = await manual("2026-06-10T01:00:00Z");
    // Rows the replaced key left behind: a marker nobody used and a day that had failed.
    await marker(clientId, "2026-06-01", "7", new Date("2026-06-01T02:30:00Z"));
    await db.insert(mdlReconciledDays).values({ clientId, day: "2026-05-31", source: "activity", status: "failed", errorCode: "http_500" });
    fake.setKeyUsage(key, { usage: 5, usageDaily: 1 });

    await reconcileClient({ clientId }, { now: at("2026-06-21") });

    expect(await eventsOf(clientId)).toEqual([]);
  });

  it("takes no marker while it is off, and reconciles only the days before it was", async () => {
    const { clientId, key } = await account({ source: "manual", status: "disabled", disabledAt: "2026-06-18T10:00:00Z" });
    await marker(clientId, "2026-06-17", "1");
    // Read before the account was switched off that morning.
    await marker(clientId, BEFORE_YESTERDAY, "3");
    await marker(clientId, YESTERDAY, "50");
    // The key still works outside the app, and spends.
    fake.setKeyUsage(key, { usage: 900, usageDaily: 1 });

    await reconcileClient({ clientId }, { now: NOW });

    expect(fake.requests).toEqual([]);
    expect(await dayOf(clientId, TODAY)).toBeUndefined();
    expect(await dayOf(clientId, "2026-06-17")).toMatchObject({ status: "ok", actualUsd: "2.000000000000" });
    for (const day of [BEFORE_YESTERDAY, YESTERDAY]) {
      expect(await dayOf(clientId, day)).toMatchObject({ status: "open", actualUsd: null });
      expect(await reconcileClientDay(clientId, day, { now: NOW })).toEqual({ status: "skipped", code: "disabled" });
    }
    await reconcileClient({ clientId, day: BEFORE_YESTERDAY }, { now: at("2026-07-08") });
    expect(await codesOf(clientId)).not.toContain("models.reconcile_stale");
  });

  it("skips the day before it was switched off when the total after it was never read", async () => {
    // Switched off before the run of the 18th could read the total that closes the 17th.
    const marked = await account({ source: "manual", status: "disabled", disabledAt: "2026-06-18T01:00:00Z" });
    await marker(marked.clientId, "2026-06-16", "1");
    await marker(marked.clientId, "2026-06-17", "2");
    // The same, and the 17th has no marker of its own either.
    const unmarked = await account({ source: "manual", status: "disabled", disabledAt: "2026-06-18T01:00:00Z" });
    await marker(unmarked.clientId, "2026-06-16", "1");

    for (const { clientId } of [marked, unmarked]) {
      expect(await reconcileClientDay(clientId, "2026-06-17", { now: NOW })).toEqual({ status: "skipped", code: "disabled" });
      // Twenty days later, still neither a failure nor a stale error for it.
      await reconcileClient({ clientId, day: "2026-06-17" }, { now: at("2026-07-07") });
      expect((await eventsOf(clientId)).filter((event) => event.data.day === "2026-06-17")).toEqual([]);
    }
  });

  it("does not trust a total that went down, or a marker older than the key", async () => {
    const lower = await manual();
    await marker(lower.clientId, YESTERDAY, "50");
    fake.setKeyUsage(lower.key, { usage: 3, usageDaily: 1 });
    expect(await reconcileClientDay(lower.clientId, YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "cumulative_decreased" });

    const old = await manual("2026-05-01T00:00:00Z");
    await marker(old.clientId, BEFORE_YESTERDAY, "1");
    await marker(old.clientId, YESTERDAY, "1", new Date("2026-04-01T00:00:00Z"));
    fake.setKeyUsage(old.key, { usage: 3, usageDaily: 1 });
    expect(await reconcileClientDay(old.clientId, YESTERDAY, { now: NOW })).toEqual({ status: "failed", code: "no_marker" });
  });

  it("takes no marker within five minutes of midnight UTC, and fails nothing for it", async () => {
    const { clientId, key } = await manual();
    await marker(clientId, YESTERDAY, "1");
    fake.setKeyUsage(key, { usage: 3, usageDaily: 1 });

    for (const time of ["2026-06-20T00:04:59Z", "2026-06-20T23:55:01Z"]) await reconcileClient({ clientId, day: YESTERDAY }, { now: new Date(time) });
    expect(await reconcileClientDay(clientId, YESTERDAY, { now: new Date("2026-06-20T00:00:00Z") })).toEqual({ status: "skipped", code: "near_midnight" });
    expect(fake.requests).toEqual([]);
    expect(await dayOf(clientId, TODAY)).toBeUndefined();
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "open", errorCode: null });
    expect(await eventsOf(clientId)).toEqual([]);

    await reconcileClient({ clientId, day: YESTERDAY }, { now: new Date("2026-06-20T00:05:00Z") });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "ok", actualUsd: "1.000000000000" });
  });

  it("says once a day that a key can no longer be read, even with no day to fail", async () => {
    const revoked = await manual("2026-06-01T01:00:00Z");
    const garbled = await manual("2026-06-01T01:00:00Z");
    await db.update(mdlClientAccounts).set({ keyEnc: "v1:garbled" }).where(eq(mdlClientAccounts.clientId, garbled.clientId));
    fake.answer("GET /key", { status: 401 });

    // Twice the same day, once the next, and again when the first ones are 20 days old.
    for (const day of [TODAY, TODAY, "2026-06-21", "2026-07-11"]) {
      await reconcileClient({ clientId: revoked.clientId }, { now: at(day) });
      await reconcileClient({ clientId: garbled.clientId }, { now: at(day) });
    }

    for (const [{ clientId }, code] of [[revoked, "http_401"], [garbled, "key_unreadable"]] as const) {
      expect(await eventsOf(clientId)).toEqual(
        [TODAY, "2026-06-21", "2026-07-11"].map((day) => ({ level: "warn", code: "models.reconcile_failed", subjectType: "client", subjectId: clientId, data: { day, code } })),
      );
    }
  });

  it("says it when a key that never gave a marker keeps failing, even in a way worth retrying", async () => {
    const stored = await manual("2026-06-18T01:00:00Z");
    // Too new to worry: its first total may simply not have been read yet.
    const recent = await manual("2026-06-19T01:00:00Z");
    // An answer without the day's usage, which every run would get again.
    fake.answer("GET /key", { status: 200, body: { data: { usage: 5 } } });

    for (const { clientId } of [stored, recent, stored]) {
      await expect(reconcileClient({ clientId }, { now: NOW })).rejects.toMatchObject({ message: "invalid_response" });
    }

    expect((await eventsOf(stored.clientId)).map((event) => [event.code, event.data])).toEqual([["models.reconcile_failed", { day: TODAY, code: "invalid_response" }]]);
    expect(await eventsOf(recent.clientId)).toEqual([]);
  });

  it("takes no marker of a key that is also the instance's or another client's, and says it without naming either", async () => {
    // Stored without the check of `setManualKey`: before it existed, or with another instance key then.
    const owner = await manual();
    const copy = await manual();
    const shared = await manual();
    const instanceKey = process.env.OPENROUTER_API_KEY as string;
    await store(copy.clientId, owner.key);
    await store(shared.clientId, instanceKey);
    for (const key of [owner.key, instanceKey]) fake.setKeyUsage(key, { usage: 9, usageDaily: 1 });
    await marker(copy.clientId, YESTERDAY, "1");

    for (const { clientId } of [copy, shared]) await reconcileClient({ clientId }, { now: NOW });

    expect(fake.requests).toEqual([]);
    expect(await dayOf(copy.clientId, YESTERDAY)).toMatchObject({ status: "failed", errorCode: "key_in_use" });
    expect((await dayOf(shared.clientId, TODAY))?.cumulativeStartUsd).toBeNull();
    expect((await eventsOf(shared.clientId)).map((event) => [event.code, event.data])).toEqual([["models.reconcile_failed", { day: TODAY, code: "key_in_use" }]]);
    const said = JSON.stringify([logs, await eventsOf(copy.clientId), await eventsOf(shared.clientId)]);
    for (const secret of [owner.key, instanceKey, owner.clientId]) expect(said).not.toContain(secret);
  });

  it("retries when today's total could not be read", async () => {
    const { clientId } = await manual();
    await marker(clientId, YESTERDAY, "1");
    fake.answer("GET /key", { status: 503 });

    await expect(reconcileClient({ clientId, day: YESTERDAY }, { now: NOW })).rejects.toMatchObject({ message: "http_503" });
    expect(await dayOf(clientId, YESTERDAY)).toMatchObject({ status: "failed", errorCode: "http_503" });
    // A passing failure is not a broken key: only the day says it.
    expect((await eventsOf(clientId)).map((event) => event.data.day)).toEqual([YESTERDAY]);
  });
});

const queued = async (clientId: string) =>
  [...(await db.execute(sql`select 1 from pgboss.job where name = ${reconcileJob.name} and singleton_key = ${clientId}`))].length;

const keySetAt = async (clientId: string) =>
  (await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId)))[0]?.keySetAt;

describe("a key replaced while its marker is being read", () => {
  it("leaves a marker that reconciles nothing for the new key", async () => {
    const { clientId, key } = await manual("2026-01-01T10:00:00Z");
    // Far ahead of the database's clock, which dates the replacement, so that the marker's day comes after it.
    const day = addDays(utcDay(new Date()), 200);
    const before = addDays(day, -1);
    const replacement = "sk-or-v1-replacement-secret-0123456789abcdef";
    fake.setKeyUsage(key, { usage: 100, usageDaily: 0 });
    fake.setKeyUsage(replacement, { usage: 500, usageDaily: 0 });
    let replaced = false;
    fake.before("GET /key", async () => {
      // The replacement asks about the new key with the same request.
      if (replaced) return;
      replaced = true;
      await setManualKey(admin, { clientId, key: replacement });
    });

    // Takes the marker of `day` with the old key, in flight while the new one is stored.
    await reconcileClient({ clientId, day: before }, { now: new Date(`${day}T12:00:00Z`) });

    expect(await dayOf(clientId, day)).toMatchObject({ cumulativeStartUsd: "100.000000000000" });
    expect((await dayOf(clientId, day))?.cumulativeAt?.getTime()).toBeLessThan(((await keySetAt(clientId)) as Date).getTime());
    // With a good marker for the day before, the old key's total still does not close it.
    await marker(clientId, before, "40");
    fake.answer("GET /key", { status: 503 });
    expect(await reconcileClientDay(clientId, before, { now: new Date(`${day}T12:00:00Z`) })).toEqual({ status: "failed", code: "http_503" });
  });
});

const accountRow = async (clientId: string) => (await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId)))[0];

/** Switches the account off twice and on again; returns when it was off since. */
const offAndOn = async (clientId: string) => {
  await setClientKeyEnabled(admin, { clientId, enabled: false });
  const since = (await accountRow(clientId))?.disabledAt;
  expect(since).toBeInstanceOf(Date);
  // Switching it off again does not move the date.
  await setClientKeyEnabled(admin, { clientId, enabled: false });
  expect((await accountRow(clientId))?.disabledAt).toEqual(since);
  await setClientKeyEnabled(admin, { clientId, enabled: true });
  expect(await accountRow(clientId)).toMatchObject({ status: "ready", disabledAt: null });
  return since as Date;
};

describe("switching an account off and on", () => {
  it("dates when it was switched off and, for a pasted key, starts its reconciliation over", async () => {
    const pasted = await account({ source: "manual" });
    const managed = await account();
    fake.keys.set(managed.hash, { hash: managed.hash, key: managed.key, workspaceId: "ws", disabled: false });
    const stored = await keySetAt(managed.clientId);

    // While off, a pasted key may have been spent elsewhere; the app's own one cannot.
    const since = await offAndOn(pasted.clientId);
    expect((await keySetAt(pasted.clientId))?.getTime()).toBeGreaterThan(since.getTime());
    await offAndOn(managed.clientId);
    expect(await keySetAt(managed.clientId)).toEqual(stored);
  });

  it("forgets the date when a key is pasted over a disabled account", async () => {
    const { clientId } = await account({ source: "manual", status: "disabled", disabledAt: "2026-06-01T10:00:00Z" });
    const key = "sk-or-v1-pasted-again-secret-0123456789abcdef";
    fake.setKeyUsage(key, { usage: 0, usageDaily: 0 });
    await setManualKey(admin, { clientId, key });
    expect(await accountRow(clientId)).toMatchObject({ status: "ready", disabledAt: null });
  });
});

describe("when a key was stored", () => {

  it("is written with a provisioned key and with a pasted one", async () => {
    const clientId = "cli_rec_provisioned";
    await provisionClientAccount(admin, { clientId, clientName: "Reconciled provisioned" });
    expect(await keySetAt(clientId)).toBeNull();
    await provisionAccount({ clientId }, { retryCount: 0, retryLimit: 5 });
    const provisioned = await keySetAt(clientId);
    expect(provisioned).toBeInstanceOf(Date);

    const key = "sk-or-v1-pasted-secret-0123456789abcdef";
    fake.setKeyUsage(key, { usage: 0, usageDaily: 0 });
    await setManualKey(admin, { clientId, key });
    expect((await keySetAt(clientId))?.getTime()).toBeGreaterThan((provisioned as Date).getTime());
  });
});

const hoursBefore = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

describe("the daily run", () => {
  it("closes abandoned and exhausted calls without changing the budget, and queues each client with a key", async () => {
    const [ready, disabled, pending] = [await account(), await account({ status: "disabled" }), await account({ status: "pending" })];
    const target = { clientId: "cli_rec_swept", botId: "bot_rec_swept" };
    const call = (hours: number, costUsd: string | null, outcome: "started" | "completed") =>
      seedCall(target.clientId, TODAY, costUsd, { botId: target.botId, keyMode: "instance", outcome, at: hoursBefore(hours) });
    const abandoned = await call(2, null, "started");
    const running = await call(0.5, null, "started");
    const exhausted = await call(7, null, "completed");
    const waiting = await call(5, null, "completed");
    const paid = await call(7, "0.4", "completed");

    await setBotSpendCap(admin, { ...target, monthlyUsd: "10" });
    resetBudgetCache(() => NOW.getTime());
    const budget = await checkBudget(target);

    await reconcileAll({ now: NOW });

    expect(await callOf(abandoned)).toMatchObject({ outcome: "failed", errorCode: "abandoned", costState: "pending" });
    expect(await callOf(running)).toMatchObject({ outcome: "started", errorCode: null, costState: "pending" });
    expect(await callOf(exhausted)).toMatchObject({ outcome: "completed", errorCode: "settle_exhausted", costState: "unavailable" });
    expect(await callOf(waiting)).toMatchObject({ costState: "pending", errorCode: null });
    expect(await callOf(paid)).toMatchObject({ costState: "known", errorCode: null });
    resetBudgetCache(() => NOW.getTime());
    expect(await checkBudget(target)).toEqual(budget);
    expect([await queued(ready.clientId), await queued(disabled.clientId), await queued(pending.clientId)]).toEqual([1, 1, 0]);

    // A settlement that arrives late still gives the call its cost.
    const swept = await callOf(exhausted);
    await upsertCalls(db, [{ ...(swept as typeof mdlCalls.$inferSelect), costUsd: "0.1", costState: "known" }]);
    expect(await callOf(exhausted)).toMatchObject({ costState: "known", costUsd: "0.100000000000" });
  });
});

describe("reconcileNow", () => {
  const today = utcDay(new Date());

  it("queues a client's reconciliation, once, or the daily run, for the admin only", async () => {
    const { clientId } = await account();
    expect(await reconcileNow(admin, { clientId, day: addDays(today, -1) })).toEqual({ queued: true });
    // A forced day does not stand in the way of the client's full run, nor of another day.
    expect(await reconcileNow(admin, { clientId })).toEqual({ queued: true });
    expect(await reconcileNow(admin, { clientId, day: addDays(today, -2) })).toEqual({ queued: true });
    // The same again already waits.
    expect(await reconcileNow(admin, { clientId })).toEqual({ queued: false });
    expect(await reconcileNow(admin, { clientId, day: addDays(today, -1) })).toEqual({ queued: false });
    expect(await reconcileNow(admin)).toEqual({ queued: true });
    await expect(reconcileNow({ kind: "client", userId: randomUUID(), clientId }, { clientId })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses a day outside the window or without a client", async () => {
    const clientId = "cli_rec_now";
    for (const input of [{ clientId, day: today }, { clientId, day: addDays(today, -31) }, { clientId, day: "2026-02-30" }, { day: addDays(today, -1) }]) {
      await expect(reconcileNow(admin, input)).rejects.toBeInstanceOf(InvalidInputError);
    }
  });
});

describe("secrets", () => {
  it("never puts a key or a key hash in events, errors, stored rows or logs", async () => {
    const managed = await account();
    const pasted = await account({ source: "manual" });
    // OpenRouter echoes everything back in its errors.
    const echo = { status: 500, body: { error: { message: `${MANAGEMENT_KEY} ${managed.key} ${managed.hash} ${pasted.key}` } } };
    fake.answer("GET /activity", echo);
    fake.answer("GET /key", echo);

    const failures: unknown[] = [];
    for (const { clientId } of [managed, pasted]) {
      failures.push(await reconcileClient({ clientId, day: YESTERDAY }, { now: NOW }).catch((error: unknown) => error));
      failures.push(await reconcileClientDay(clientId, YESTERDAY, { now: NOW }));
    }

    expect(logs.length).toBeGreaterThan(0);
    const surfaces = JSON.stringify([
      failures.map((failure) => (failure instanceof Error ? [failure.message, failure.stack] : failure)),
      logs,
      [...(await db.execute(sql`select * from plt_events`))],
      [...(await db.execute(sql`select * from mdl_reconciled_days`))],
    ]);
    for (const secret of [MANAGEMENT_KEY, managed.key, managed.hash, pasted.key]) expect(surfaces).not.toContain(secret);
  });
});
