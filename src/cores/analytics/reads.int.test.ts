import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { analyticsStatus, botInsights, clientInsights, conversationAnalyses, listAnalyses, setAnalyticsSettings } from "./index";
import { newClient, seedAnalysis, tag } from "./internal/test-kit";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const day = (offset: number) => new Date(Date.UTC(2026, 5, 10 + offset, 12));
const period = { from: day(0), to: day(10) };

/** Two clients with a bot each and the same marker words, so a leak cannot hide behind different values. */
async function twoClients() {
  const [a, b] = [await newClient(db), await newClient(db)];
  return { a: { clientId: a, botId: tag() }, b: { clientId: b, botId: tag() } };
}

describe("botInsights", () => {
  it("counts what worked in the period: share resolved without the unclear, sentiment and its mean, top intents, flags and unanswered", async () => {
    const { a } = await twoClients();
    const seed = (patch: Parameters<typeof seedAnalysis>[1] extends infer R ? Partial<R> : never) => seedAnalysis(db, { ...a, analyzedAt: day(1), ...patch } as never);
    await seed({ resolution: "resolved", sentiment: "positive", intent: "price" });
    await seed({ resolution: "resolved", sentiment: "positive", intent: "price", flag: "complaint" });
    await seed({ resolution: "unresolved", sentiment: "negative", intent: "technical", unanswered: ["¿Hacéis envíos?", "¿Y a Canarias?"] });
    await seed({ resolution: "unclear", sentiment: "neutral", intent: "other", unanswered: ["¿Dónde estáis?"] });
    // Outside the period, failed, or another bot's: none of them counts.
    await seed({ analyzedAt: day(-1) });
    await seed({ analyzedAt: day(10) });
    await seed({ status: "failed" });
    await seedAnalysis(db, { clientId: a.clientId, botId: tag(), analyzedAt: day(1) });

    expect(await botInsights(admin, { botId: a.botId, ...period })).toEqual({
      analyzed: 4,
      resolved: 2,
      unresolved: 1,
      unclear: 1,
      // 2 resolved of 3 judged (the unclear one is out of the share).
      resolvedPercent: 66.7,
      sentiment: { negative: 1, neutral: 1, positive: 2 },
      // (2 positive − 1 negative) / 4.
      sentimentMean: 0.25,
      topIntents: [
        { intent: "price", count: 2 },
        { intent: "other", count: 1 },
        { intent: "technical", count: 1 },
      ],
      flagged: 1,
      withUnanswered: 2,
    });
  });

  it("says no share when nothing was judged, and an empty summary when nothing was analysed", async () => {
    const { a } = await twoClients();
    await seedAnalysis(db, { ...a, analyzedAt: day(1), resolution: "unclear", sentiment: "negative" });
    expect(await botInsights(admin, { botId: a.botId, ...period })).toMatchObject({ analyzed: 1, resolvedPercent: null, sentimentMean: -1 });
    expect(await botInsights(admin, { botId: tag(), ...period })).toEqual({
      analyzed: 0,
      resolved: 0,
      unresolved: 0,
      unclear: 0,
      resolvedPercent: null,
      sentiment: { negative: 0, neutral: 0, positive: 0 },
      sentimentMean: null,
      topIntents: [],
      flagged: 0,
      withUnanswered: 0,
    });
    await expect(botInsights(admin, { botId: a.botId, from: "x" as never, to: period.to })).rejects.toThrow(InvalidInputError);
  });

  it("gives a client user its own client's numbers only, and answers another client's bot, an unknown one and a malformed id the same", async () => {
    const { a, b } = await twoClients();
    for (const side of [a, b]) {
      await seedAnalysis(db, { ...side, analyzedAt: day(1), flag: "abuse" });
      await seedAnalysis(db, { ...side, analyzedAt: day(2) });
    }
    expect((await botInsights(asClient(a.clientId), { botId: a.botId, ...period })).analyzed).toBe(2);
    const foreign = await botInsights(asClient(a.clientId), { botId: b.botId, ...period });
    expect(foreign).toEqual(await botInsights(asClient(a.clientId), { botId: tag(), ...period }));
    expect(foreign).toEqual(await botInsights(asClient(a.clientId), { botId: "not a bot id!", ...period }));
    expect(foreign.analyzed).toBe(0);
    expect(await botInsights(asClient("nope"), { botId: a.botId, ...period })).toMatchObject({ analyzed: 0 });
  });
});

describe("clientInsights", () => {
  it("adds up every bot of one client in the period, and no other client's", async () => {
    const { a, b } = await twoClients();
    await seedAnalysis(db, { ...a, analyzedAt: day(1), resolution: "resolved", intent: "price" });
    await seedAnalysis(db, { clientId: a.clientId, botId: tag(), analyzedAt: day(2), resolution: "unresolved", intent: "price", flag: "abuse" });
    await seedAnalysis(db, { ...a, analyzedAt: day(10) });
    await seedAnalysis(db, { ...a, analyzedAt: day(1), status: "failed" });
    await seedAnalysis(db, { ...b, analyzedAt: day(1) });

    const own = await clientInsights(asClient(a.clientId), { clientId: a.clientId, ...period });
    expect(own).toMatchObject({ analyzed: 2, resolved: 1, unresolved: 1, unclear: 0, resolvedPercent: 50, flagged: 1, topIntents: [{ intent: "price", count: 2 }] });
    expect(await clientInsights(admin, { clientId: a.clientId, ...period })).toEqual(own);

    const asA = asClient(a.clientId);
    const foreign = await clientInsights(asA, { clientId: b.clientId, ...period });
    expect(foreign).toEqual(await botInsights(asA, { botId: tag(), ...period }));
    expect(foreign).toEqual(await clientInsights(asA, { clientId: randomUUID(), ...period }));
    expect(foreign).toEqual(await clientInsights(asA, { clientId: "not-a-uuid", ...period }));
    expect(await clientInsights(asClient("nope"), { clientId: a.clientId, ...period })).toEqual(foreign);
  });
});

describe("analyticsStatus", () => {
  it("says to the admin and to a client user whether the analysis is on and the idle minutes, and nothing else", async () => {
    const client = asClient(await newClient(db));
    await setAnalyticsSettings(admin, { model: null, idleMinutes: 30 });
    expect(await analyticsStatus(client)).toEqual({ enabled: false, idleMinutes: 30 });
    await setAnalyticsSettings(admin, { model: "vendor/secret-model", idleMinutes: 45 });
    expect(await analyticsStatus(client)).toEqual({ enabled: true, idleMinutes: 45 });
    expect(await analyticsStatus(admin)).toEqual({ enabled: true, idleMinutes: 45 });
    // Leave the shared settings off, as the other files of the run expect.
    await setAnalyticsSettings(admin, { model: null, idleMinutes: 30 });
  });
});

describe("conversationAnalyses", () => {
  it("returns the analyses of the named conversations the scope can see, and nothing for the rest", async () => {
    const { a, b } = await twoClients();
    const own = await seedAnalysis(db, { ...a, summaryEs: "propio" });
    const foreign = await seedAnalysis(db, { ...b, summaryEs: "ajeno" });
    const failed = await seedAnalysis(db, { ...a, status: "failed" });

    const asA = await conversationAnalyses(asClient(a.clientId), [own, foreign, failed, randomUUID(), "malformed"]);
    expect(asA.map((analysis) => analysis.conversationId)).toEqual([own]);
    expect(asA[0]).toMatchObject({ summaryEs: "propio", botId: a.botId, flag: null });
    // The model that answered is for the admin's diagnosis: no reader gets it.
    expect(JSON.stringify(asA)).not.toContain("vendor/model");
    expect((await conversationAnalyses(admin, [own, foreign])).map((analysis) => analysis.conversationId).toSorted()).toEqual([own, foreign].toSorted());
    expect(await conversationAnalyses(asClient(a.clientId), [])).toEqual([]);
    await expect(conversationAnalyses(admin, Array.from({ length: 101 }, () => randomUUID()))).rejects.toThrow(InvalidInputError);
  });
});

describe("listAnalyses", () => {
  it("lists the scope's analyses newest first with filters by bot, resolution and flag, and pages with a cursor bound to its scope", async () => {
    const { a, b } = await twoClients();
    const unresolved = await seedAnalysis(db, { ...a, analyzedAt: day(1), resolution: "unresolved" });
    const flagged = await seedAnalysis(db, { ...a, analyzedAt: day(2), flag: "human_requested" });
    const resolved = await seedAnalysis(db, { ...a, analyzedAt: day(3) });
    await seedAnalysis(db, { ...a, analyzedAt: day(4), status: "failed" });
    await seedAnalysis(db, { ...b, analyzedAt: day(2), resolution: "unresolved", flag: "abuse" });
    const asA = asClient(a.clientId);

    const all = await listAnalyses(asA, { ...period });
    expect(all.items.map((item) => item.conversationId)).toEqual([resolved, flagged, unresolved]);
    expect(all.total).toBe(3);
    expect((await listAnalyses(asA, { ...period, resolution: "unresolved" })).items.map((item) => item.conversationId)).toEqual([unresolved]);
    expect((await listAnalyses(asA, { ...period, flagged: true })).items.map((item) => item.conversationId)).toEqual([flagged]);
    expect((await listAnalyses(asA, { ...period, botId: tag() })).total).toBe(0);
    expect((await listAnalyses(asA, { ...period, botId: b.botId })).total).toBe(0);
    expect((await listAnalyses(admin, { ...period, botId: b.botId })).total).toBe(1);

    const first = await listAnalyses(asA, { ...period, limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await listAnalyses(asA, { ...period, limit: 2, cursor: first.nextCursor as string });
    expect(second.items.map((item) => item.conversationId)).toEqual([unresolved]);
    // Another client's cursor is as invalid as one that never existed.
    await expect(listAnalyses(asClient(b.clientId), { ...period, limit: 2, cursor: first.nextCursor as string })).rejects.toThrow(InvalidCursorError);
    expect((await listAnalyses(asClient(b.clientId), { ...period, limit: 2 })).items.every((item) => item.botId === b.botId)).toBe(true);
  });
});
