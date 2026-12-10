import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { InvalidRecordError, type EventInput } from "@/platform/events";

import { admitSession, createLimiter, ipBuckets, resetLimits, type TestLimiter } from "./internal/limits";

const HOUR = 3_600_000;
const MINUTE = 60_000;

let clock: number;
let events: EventInput[];
let limiter: TestLimiter;

const now = () => clock;
const record = async (event: EventInput) => {
  events.push(event);
};

beforeEach(() => {
  clock = Date.UTC(2026, 11, 9, 10, 0, 0);
  events = [];
  limiter = createLimiter({ now, record });
});

const client = "6f1c2b1e-0d3a-4c58-9b7e-3a1f5d2c8e90";
const bot = { clientId: client, botId: "bot_1" };
const session = (ip: string, ids = bot) => limiter.admitSession({ ip, ...ids });
const read = (ip: string) => limiter.admitRead({ ip });
const turn = (ip: string, conversationId: string, ids = bot) => limiter.admitTurn({ ip, conversationId, ...ids });

/** Admits a turn and releases it at once, as a finished turn does. */
async function finishedTurn(ip: string, conversationId: string, ids = bot) {
  const admission = await turn(ip, conversationId, ids);
  if (admission.ok) admission.release();
  return admission;
}

async function repeat<T>(times: number, run: (i: number) => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < times; i++) results.push(await run(i));
  return results;
}

/** Distinct IPv4 addresses. */
const v4 = (i: number) => `10.0.${Math.floor(i / 100)}.${i % 100}`;
/** One address in each of the /64s of 2001:db8:1::/48. */
const v6 = (net64: number) => `2001:db8:1:${net64.toString(16)}::1`;

const allOk = (admissions: { ok: boolean }[]) => admissions.every((admission) => admission.ok);

describe("sessions per IP", () => {
  it("admits 10 sessions per hour and IP, then rejects until the window ends", async () => {
    expect(allOk(await repeat(10, () => session("192.0.2.1")))).toBe(true);
    expect(await session("192.0.2.1")).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await session("192.0.2.2")).ok).toBe(true);

    clock += HOUR;
    expect(allOk(await repeat(10, () => session("192.0.2.1")))).toBe(true);
    expect((await session("192.0.2.1")).ok).toBe(false);
  });

  it("admits 300 sessions per hour and bot", async () => {
    expect(allOk(await repeat(300, (i) => session(v4(i))))).toBe(true);
    expect(await session("192.0.2.1")).toEqual({ ok: false, limit: "bot", retryAfterSeconds: 3600 });
    expect((await session("192.0.2.1", { clientId: client, botId: "bot_2" })).ok).toBe(true);
  });

  it("admits 50 sessions per hour and IPv6 /48, however its /64s rotate", async () => {
    expect(allOk(await repeat(50, (i) => session(v6(i))))).toBe(true);
    expect(await session(v6(50))).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await session("2001:db8:2::1")).ok).toBe(true);
  });

  it("answers with the seconds left in the window, rounded up and at least 1", async () => {
    await repeat(10, () => session("192.0.2.1"));
    clock += 1_000_500;
    expect(await session("192.0.2.1")).toMatchObject({ retryAfterSeconds: 2600 });
    clock += 2_599_400;
    expect(await session("192.0.2.1")).toMatchObject({ retryAfterSeconds: 1 });
  });
});

describe("turns", () => {
  it("admits 20 turns per session in 10 minutes", async () => {
    const conversation = randomUUID();
    expect(allOk(await repeat(20, () => finishedTurn("192.0.2.1", conversation)))).toBe(true);
    expect(await turn("192.0.2.1", conversation)).toEqual({ ok: false, limit: "session", retryAfterSeconds: 600 });
    expect((await finishedTurn("192.0.2.1", randomUUID())).ok).toBe(true);

    clock += 10 * MINUTE;
    expect((await finishedTurn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("admits 120 turns per hour and IP", async () => {
    expect(allOk(await repeat(120, () => finishedTurn("192.0.2.1", randomUUID())))).toBe(true);
    expect(await turn("192.0.2.1", randomUUID())).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await finishedTurn("192.0.2.2", randomUUID())).ok).toBe(true);
  });

  it("admits 1000 turns per hour and bot", async () => {
    expect(allOk(await repeat(1000, (i) => finishedTurn(v4(i), randomUUID())))).toBe(true);
    expect(await turn("192.0.2.1", randomUUID())).toEqual({ ok: false, limit: "bot", retryAfterSeconds: 3600 });
    expect((await finishedTurn("192.0.2.1", randomUUID(), { clientId: client, botId: "bot_2" })).ok).toBe(true);
  });

  it("reports the blocking window that ends last", async () => {
    const conversation = randomUUID();
    await repeat(20, () => finishedTurn("192.0.2.1", conversation));
    clock += 5 * MINUTE;
    await repeat(100, () => finishedTurn("192.0.2.1", randomUUID()));
    // The session window ends in 5 minutes, the IP window in 55.
    expect(await turn("192.0.2.1", conversation)).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3300 });
  });

  it("consumes nothing when it rejects", async () => {
    const conversation = randomUUID();
    await repeat(20, () => finishedTurn("192.0.2.1", conversation));
    expect(allOk(await repeat(50, () => turn("192.0.2.1", conversation)))).toBe(false);
    // Had the 50 rejections counted against the IP, it would run out before 100 more.
    expect(allOk(await repeat(100, () => finishedTurn("192.0.2.1", randomUUID())))).toBe(true);
    expect((await turn("192.0.2.1", randomUUID())).ok).toBe(false);
  });
});

describe("reads", () => {
  it("admits 600 reads per hour and IP, then rejects until the window ends", async () => {
    expect(allOk(await repeat(600, () => read("192.0.2.1")))).toBe(true);
    expect(await read("192.0.2.1")).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await read("192.0.2.2")).ok).toBe(true);

    clock += HOUR;
    expect((await read("192.0.2.1")).ok).toBe(true);
  });

  it("admits 3000 reads per hour and IPv6 /48, however its /64s rotate", async () => {
    // 500 reads in each of 6 /64s: no /64 reaches 600.
    expect(allOk(await repeat(3000, (i) => read(v6(Math.floor(i / 500)))))).toBe(true);
    expect(await read(v6(7))).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await read("2001:db8:2::1")).ok).toBe(true);
  });

  it("consumes nothing when it rejects, records no event, and shares no counter with sessions or turns", async () => {
    await repeat(600, () => read("192.0.2.1"));
    await repeat(50, () => read("192.0.2.1"));
    expect(events).toEqual([]);
    expect(allOk(await repeat(10, () => session("192.0.2.1")))).toBe(true);
    expect((await finishedTurn("192.0.2.1", randomUUID())).ok).toBe(true);
  });
});

describe("turns per IPv6 /48", () => {
  it("admits 600 turns per hour and /48", async () => {
    // 10 turns in each of 60 /64s and 600 sessions: no /64 or session limit is reached.
    expect(allOk(await repeat(600, (i) => finishedTurn(v6(Math.floor(i / 10)), randomUUID())))).toBe(true);
    expect(await turn("2001:db8:1:ffff::1", randomUUID())).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await finishedTurn("2001:db8:2::1", randomUUID())).ok).toBe(true);
  });
});

describe("turn in flight", () => {
  it("admits one turn at a time per session", async () => {
    const conversation = randomUUID();
    const first = await turn("192.0.2.1", conversation);
    expect(first.ok).toBe(true);
    expect(await turn("192.0.2.2", conversation)).toEqual({ ok: false, limit: "session", retryAfterSeconds: 2 });
    expect((await finishedTurn("192.0.2.1", randomUUID())).ok).toBe(true);

    if (first.ok) first.release();
    expect((await finishedTurn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("releases only its own turn, however many times release is called", async () => {
    const conversation = randomUUID();
    const first = await turn("192.0.2.1", conversation);
    if (!first.ok) throw new Error("expected the first turn to be admitted");
    first.release();
    const second = await turn("192.0.2.1", conversation);
    expect(second.ok).toBe(true);
    first.release();
    expect((await turn("192.0.2.1", conversation)).ok).toBe(false);
  });

  it("does not count rejected concurrent turns against the session", async () => {
    const conversation = randomUUID();
    const first = await turn("192.0.2.1", conversation);
    await repeat(30, () => turn("192.0.2.1", conversation));
    if (first.ok) first.release();
    expect(allOk(await repeat(19, () => finishedTurn("192.0.2.1", conversation)))).toBe(true);
    expect(await turn("192.0.2.1", conversation)).toMatchObject({ ok: false, limit: "session", retryAfterSeconds: 600 });
  });

  it("ignores a turn left in flight for more than 5 minutes", async () => {
    const conversation = randomUUID();
    await turn("192.0.2.1", conversation);
    clock += 5 * MINUTE;
    expect((await turn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("keeps the lock of a turn that renews it, however long the turn runs, and lets go 5 minutes after the last renewal", async () => {
    const conversation = randomUUID();
    const running = await turn("192.0.2.1", conversation);
    if (!running.ok) throw new Error("expected the turn to be admitted");
    for (let minute = 0; minute < 30; minute++) {
      clock += MINUTE;
      running.renew();
      expect(await turn("192.0.2.1", conversation)).toMatchObject({ ok: false, limit: "session", retryAfterSeconds: 2 });
    }
    clock += 5 * MINUTE;
    expect((await turn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("does not let a turn that outlived its lock renew or release the one of a later turn", async () => {
    const conversation = randomUUID();
    const stale = await turn("192.0.2.1", conversation);
    clock += 5 * MINUTE;
    const later = await turn("192.0.2.1", conversation);
    if (!stale.ok || !later.ok) throw new Error("expected both turns to be admitted");
    clock += 4 * MINUTE;
    stale.renew();
    clock += 2 * MINUTE;
    // The later turn's lock ran out at 5 minutes; the stale turn's renewal did not extend it.
    expect((await turn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("does not renew a lock that was released", async () => {
    const conversation = randomUUID();
    const done = await turn("192.0.2.1", conversation);
    if (!done.ok) throw new Error("expected the turn to be admitted");
    done.release();
    done.renew();
    expect((await turn("192.0.2.1", conversation)).ok).toBe(true);
  });

  it("sweeps a lock that was never released once its TTL has passed", async () => {
    await turn("192.0.2.1", randomUUID());
    expect(limiter.sizes().in_flight).toBe(1);
    clock += 6 * MINUTE;
    await finishedTurn("192.0.2.2", randomUUID());
    expect(limiter.sizes().in_flight).toBe(0);
  });

  it("does not release a later turn when a turn that outlived its lock ends", async () => {
    const conversation = randomUUID();
    const stale = await turn("192.0.2.1", conversation);
    clock += 5 * MINUTE;
    expect((await turn("192.0.2.1", conversation)).ok).toBe(true);
    if (stale.ok) stale.release();
    expect(await turn("192.0.2.1", conversation)).toMatchObject({ ok: false, limit: "session", retryAfterSeconds: 2 });
  });
});

describe("IP keys", () => {
  it.each([
    ["192.0.2.1", { ip: "192.0.2.1" }],
    ["::ffff:192.0.2.1", { ip: "192.0.2.1" }],
    ["::FFFF:c000:201", { ip: "192.0.2.1" }],
    ["2001:db8:1:2::1", { ip: "2001:db8:1:2::/64", net48: "2001:db8:1::/48" }],
    ["2001:DB8:0001:0002:ffff:ffff:ffff:ffff", { ip: "2001:db8:1:2::/64", net48: "2001:db8:1::/48" }],
    ["2001:db8::", { ip: "2001:db8:0:0::/64", net48: "2001:db8:0::/48" }],
    ["::1", { ip: "0:0:0:0::/64", net48: "0:0:0::/48" }],
    ["64:ff9b::192.0.2.1", { ip: "64:ff9b:0:0::/64", net48: "64:ff9b:0::/48" }],
    ["fe80::1%eth0", { ip: "fe80:0:0:0::/64", net48: "fe80:0:0::/48" }],
    ["", { ip: "unknown" }],
    ["not-an-ip", { ip: "unknown" }],
    ["192.0.2.256", { ip: "unknown" }],
    ["192.0.2.1:8080", { ip: "unknown" }],
  ])("buckets %j as %j", (ip, buckets) => {
    expect(ipBuckets(ip)).toEqual(buckets);
  });

  it("groups IPv6 addresses by /64", async () => {
    await repeat(5, () => session("2001:db8:1:2::1"));
    await repeat(5, () => session("2001:db8:1:2:ffff::9"));
    expect(await session("2001:db8:1:2::abcd")).toMatchObject({ ok: false, limit: "ip" });
    expect((await session("2001:db8:1:3::1")).ok).toBe(true);
  });

  it("counts an IPv4-mapped IPv6 address as the IPv4 address", async () => {
    await repeat(5, () => session("192.0.2.1"));
    await repeat(5, () => session("::ffff:192.0.2.1"));
    expect((await session("192.0.2.1")).ok).toBe(false);
  });

  it("puts every invalid or missing IP in one shared bucket", async () => {
    await repeat(5, () => session(""));
    await repeat(5, () => session("garbage"));
    expect((await session("also garbage")).ok).toBe(false);
  });
});

describe("memory bound", () => {
  it("rejects new keys while a map is full of live windows, and admits them once expired windows are swept", async () => {
    limiter = createLimiter({ now, record, maxKeys: 3 });
    expect(allOk(await repeat(3, (i) => session(`192.0.2.${i}`)))).toBe(true);
    expect(await session("192.0.2.9")).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 60 });
    expect((await session("192.0.2.0")).ok).toBe(true);
    expect(events).toEqual([]);

    clock += HOUR;
    expect((await session("192.0.2.9")).ok).toBe(true);
  });

  it("never creates /64 keys once their /48 is exhausted", async () => {
    limiter = createLimiter({ now, record, maxKeys: 100 });
    const admissions = await repeat(200, (i) => session(v6(i)));
    expect(admissions.filter((admission) => admission.ok)).toHaveLength(50);
    expect(limiter.sizes().sessions_per_ip).toBe(50);
    // The /64 map is not full: another /48 still gets in.
    expect((await session("2001:db8:2::1")).ok).toBe(true);
  });
});

const call = (conversationId: string, personalData = false, ids = bot) => limiter.admitToolCall({ conversationId, personalData, ...ids });
const toolEvents = () => events.filter((event) => event.code === "conversations.tool_rate_limited");

describe("tool calls", () => {
  it("admits 15 calls per session and hour, refuses the 16th and admits again when the window ends", async () => {
    const conversation = randomUUID();
    expect(allOk(await repeat(15, () => call(conversation)))).toBe(true);
    expect(await call(conversation)).toEqual({ ok: false, limit: "session" });
    expect((await call(randomUUID())).ok).toBe(true);

    clock += HOUR;
    expect((await call(conversation)).ok).toBe(true);
  });

  it("admits 5 personal-data calls per session and hour, and still admits others while the session is under 15", async () => {
    const conversation = randomUUID();
    expect(allOk(await repeat(5, () => call(conversation, true)))).toBe(true);
    expect(await call(conversation, true)).toEqual({ ok: false, limit: "personal" });
    expect(allOk(await repeat(10, () => call(conversation)))).toBe(true);
    expect(await call(conversation)).toEqual({ ok: false, limit: "session" });
  });

  it("counts a refused personal call nowhere: the session keeps its room", async () => {
    const conversation = randomUUID();
    await repeat(5, () => call(conversation, true));
    await repeat(3, () => call(conversation, true));
    expect(allOk(await repeat(10, () => call(conversation)))).toBe(true);
  });

  it("admits 300 calls per bot and hour whatever the session, and refuses the 301st", async () => {
    expect(allOk(await repeat(300, () => call(randomUUID())))).toBe(true);
    expect(await call(randomUUID())).toEqual({ ok: false, limit: "bot" });
    expect((await call(randomUUID(), false, { clientId: client, botId: "bot_2" })).ok).toBe(true);
    clock += HOUR;
    expect((await call(randomUUID())).ok).toBe(true);
  });

  it("admits 60 personal-data calls per bot and hour across sessions, refuses the 61st and still admits a call without personal data", async () => {
    // 12 sessions of 5: each is within its own window.
    for (let sessions = 0; sessions < 12; sessions++) {
      const conversation = randomUUID();
      expect(allOk(await repeat(5, () => call(conversation, true)))).toBe(true);
    }
    expect(await call(randomUUID(), true)).toEqual({ ok: false, limit: "bot_personal" });
    expect((await call(randomUUID())).ok).toBe(true);
    expect(toolEvents().map((event) => event.data)).toEqual([{ limit: "bot_personal" }]);

    clock += HOUR;
    expect((await call(randomUUID(), true)).ok).toBe(true);
  });

  it("consumes nothing of the session when the bot's window refuses", async () => {
    await repeat(300, () => call(randomUUID()));
    const conversation = randomUUID();
    expect(await call(conversation)).toEqual({ ok: false, limit: "bot" });
    expect(limiter.sizes().tool_calls_per_session).toBe(300);
    expect(limiter.sizes().personal_tool_calls_per_session).toBe(0);
    // The refused call left no counter for its session: it can still spend its 15 once the bot's window is over.
    clock += HOUR;
    expect(allOk(await repeat(15, () => call(conversation)))).toBe(true);
  });
  it("records one event per window, with ids only", async () => {
    const conversation = randomUUID();
    await repeat(15, () => call(conversation));
    await repeat(3, () => call(conversation));
    expect(toolEvents()).toEqual([
      { level: "warn", code: "conversations.tool_rate_limited", clientId: client, subjectType: "bot", subjectId: "bot_1", data: { limit: "session" } },
    ]);
    expect(JSON.stringify(events)).not.toContain(conversation);

    clock += HOUR;
    await repeat(16, () => call(conversation));
    expect(toolEvents()).toHaveLength(2);
  });

  it("records the personal window apart from the session's", async () => {
    const conversation = randomUUID();
    await repeat(6, () => call(conversation, true));
    expect(toolEvents().map((event) => event.data)).toEqual([{ limit: "personal" }]);
  });
});

describe("events", () => {
  it("records the first rejection of each key and window, with ids only", async () => {
    await repeat(10, () => session("192.0.2.1"));
    await repeat(3, () => session("192.0.2.1"));
    expect(events).toEqual([
      { level: "warn", code: "conversations.rate_limited", clientId: client, subjectType: "bot", subjectId: "bot_1", data: { limit: "ip" } },
    ]);
    expect(JSON.stringify(events)).not.toContain("192.0.2");

    clock += HOUR;
    await repeat(11, () => session("192.0.2.1"));
    expect(events).toHaveLength(2);
  });

  it("records nothing for a turn already in flight", async () => {
    const conversation = randomUUID();
    await turn("192.0.2.1", conversation);
    await turn("192.0.2.1", conversation);
    expect(events).toEqual([]);
  });

  it("still rejects when the event write fails", async () => {
    // Like the real record(): a failed write returns false instead of throwing.
    limiter = createLimiter({ now, record: async () => false });
    await repeat(10, () => session("192.0.2.1"));
    expect(await session("192.0.2.1")).toMatchObject({ ok: false, limit: "ip" });
  });
});

describe("input", () => {
  it("rejects ids that are not identifiers", async () => {
    await expect(limiter.admitSession({ ip: "192.0.2.1", clientId: "Ana García", botId: "bot_1" })).rejects.toThrow(InvalidRecordError);
    // A well-formed identifier is still not a client id.
    await expect(limiter.admitSession({ ip: "192.0.2.1", clientId: "cli_1", botId: "bot_1" })).rejects.toThrow(InvalidRecordError);
    await expect(limiter.admitTurn({ ip: "192.0.2.1", clientId: client, botId: "bot_1", conversationId: "nope" })).rejects.toThrow(InvalidRecordError);
  });
});

describe("shared limiter", () => {
  it("is replaced by resetLimits", async () => {
    resetLimits({ now, record });
    await repeat(10, () => admitSession({ ip: "192.0.2.1", ...bot }));
    expect((await admitSession({ ip: "192.0.2.1", ...bot })).ok).toBe(false);
    resetLimits({ now, record });
    expect((await admitSession({ ip: "192.0.2.1", ...bot })).ok).toBe(true);
    resetLimits();
  });
});
