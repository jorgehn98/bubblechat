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
/** Distinct addresses in 10.0.0.0/8, up to sixteen million. */
const tenNet = (i: number) => `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`;
/** One address in each of the /64s of 2001:db8:1::/48. */
const v6 = (net64: number) => `2001:db8:1:${net64.toString(16)}::1`;

const allOk = (admissions: { ok: boolean }[]) => admissions.every((admission) => admission.ok);

describe("sessions per IP", () => {
  it("admits 100 sessions per hour and IP, then rejects until the window ends", async () => {
    expect(allOk(await repeat(100, () => session("192.0.2.1")))).toBe(true);
    expect(await session("192.0.2.1")).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await session("192.0.2.2")).ok).toBe(true);

    clock += HOUR;
    expect(allOk(await repeat(100, () => session("192.0.2.1")))).toBe(true);
    expect((await session("192.0.2.1")).ok).toBe(false);
  });

  it("puts no ceiling on a bot: 2000 sessions from different IPs are all admitted", async () => {
    expect(allOk(await repeat(2000, (i) => session(v4(i))))).toBe(true);
  });

  it("admits 500 sessions per hour and IPv6 /48, however its /64s rotate", async () => {
    expect(allOk(await repeat(500, (i) => session(v6(i))))).toBe(true);
    expect(await session(v6(500))).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await session("2001:db8:2::1")).ok).toBe(true);
  });

  it("answers with the seconds left in the window, rounded up and at least 1", async () => {
    await repeat(100, () => session("192.0.2.1"));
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

  it("admits 1000 turns per hour and IP", async () => {
    expect(allOk(await repeat(1000, () => finishedTurn("192.0.2.1", randomUUID())))).toBe(true);
    expect(await turn("192.0.2.1", randomUUID())).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await finishedTurn("192.0.2.2", randomUUID())).ok).toBe(true);
  });

  it("puts no ceiling on a bot: 3000 turns in an hour from different IPs and sessions are all admitted", async () => {
    expect(allOk(await repeat(3000, (i) => finishedTurn(v4(i), randomUUID())))).toBe(true);
  });

  it("reports the blocking window that ends last", async () => {
    const conversation = randomUUID();
    await repeat(20, () => finishedTurn("192.0.2.1", conversation));
    clock += 5 * MINUTE;
    await repeat(980, () => finishedTurn("192.0.2.1", randomUUID()));
    // The session window ends in 5 minutes, the IP window in 55.
    expect(await turn("192.0.2.1", conversation)).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3300 });
  });

  it("consumes nothing when it rejects", async () => {
    const conversation = randomUUID();
    await repeat(20, () => finishedTurn("192.0.2.1", conversation));
    expect(allOk(await repeat(50, () => turn("192.0.2.1", conversation)))).toBe(false);
    // Had the 50 rejections counted against the IP, it would run out before 980 more.
    expect(allOk(await repeat(980, () => finishedTurn("192.0.2.1", randomUUID())))).toBe(true);
    expect((await turn("192.0.2.1", randomUUID())).ok).toBe(false);
  });
});

describe("reads", () => {
  it("admits 6000 reads per hour and IP, then rejects until the window ends", async () => {
    expect(allOk(await repeat(6000, () => read("192.0.2.1")))).toBe(true);
    expect(await read("192.0.2.1")).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await read("192.0.2.2")).ok).toBe(true);

    clock += HOUR;
    expect((await read("192.0.2.1")).ok).toBe(true);
  });

  it("admits 30000 reads per hour and IPv6 /48, however its /64s rotate", async () => {
    // 5000 reads in each of 6 /64s: no /64 reaches 6000.
    expect(allOk(await repeat(30_000, (i) => read(v6(Math.floor(i / 5000)))))).toBe(true);
    expect(await read(v6(7))).toEqual({ ok: false, limit: "ip", retryAfterSeconds: 3600 });
    expect((await read("2001:db8:2::1")).ok).toBe(true);
  });

  it("consumes nothing when it rejects, records no event, and shares no counter with sessions or turns", async () => {
    await repeat(6000, () => read("192.0.2.1"));
    await repeat(50, () => read("192.0.2.1"));
    expect(events).toEqual([]);
    expect(allOk(await repeat(100, () => session("192.0.2.1")))).toBe(true);
    expect((await finishedTurn("192.0.2.1", randomUUID())).ok).toBe(true);
  });
});

describe("turns per IPv6 /48", () => {
  it("admits 5000 turns per hour and /48", async () => {
    // 100 turns in each of 50 /64s and 5000 sessions: no /64 or session limit is reached.
    expect(allOk(await repeat(5000, (i) => finishedTurn(v6(Math.floor(i / 100)), randomUUID())))).toBe(true);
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

  it("lends the lock without counting a turn: nobody else gets one until it is released, and an admission takes it over", async () => {
    const conversation = randomUUID();
    await repeat(19, () => finishedTurn("192.0.2.1", conversation));
    for (let i = 0; i < 5; i++) limiter.lockTurn(conversation)?.release();

    const lock = limiter.lockTurn(conversation);
    if (!lock) throw new Error("expected the lock");
    expect(limiter.lockTurn(conversation)).toBeNull();
    const twentieth = await limiter.admitTurn({ ip: "192.0.2.1", conversationId: conversation, ...bot, lock });
    if (!twentieth.ok) throw new Error("expected the 20th turn to be admitted");
    expect(limiter.lockTurn(conversation)).toBeNull();
    twentieth.release();

    const refused = limiter.lockTurn(conversation);
    if (!refused) throw new Error("expected the lock");
    expect(await limiter.admitTurn({ ip: "192.0.2.1", conversationId: conversation, ...bot, lock: refused })).toEqual({ ok: false, limit: "session", retryAfterSeconds: 600 });
    refused.release();
    expect(limiter.lockTurn(conversation)).not.toBeNull();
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
    await repeat(50, () => session("2001:db8:1:2::1"));
    await repeat(50, () => session("2001:db8:1:2:ffff::9"));
    expect(await session("2001:db8:1:2::abcd")).toMatchObject({ ok: false, limit: "ip" });
    expect((await session("2001:db8:1:3::1")).ok).toBe(true);
  });

  it("counts an IPv4-mapped IPv6 address as the IPv4 address", async () => {
    await repeat(50, () => session("192.0.2.1"));
    await repeat(50, () => session("::ffff:192.0.2.1"));
    expect((await session("192.0.2.1")).ok).toBe(false);
  });

  it("puts every invalid or missing IP in one shared bucket", async () => {
    await repeat(50, () => session(""));
    await repeat(50, () => session("garbage"));
    expect((await session("also garbage")).ok).toBe(false);
  });
});

describe("memory bound", () => {
  it("never refuses a new key for lack of room: a full map gives up its oldest window instead", async () => {
    limiter = createLimiter({ now, record, maxKeys: 3 });
    // The first key spends all its sessions; then three more keys come, and the map holds only 3.
    await repeat(100, () => session("192.0.2.1"));
    expect((await session("192.0.2.1")).ok).toBe(false);
    clock += MINUTE;
    expect(allOk(await repeat(3, (i) => session(`192.0.2.${10 + i}`)))).toBe(true);
    expect(limiter.sizes().sessions_per_ip).toBe(3);
    expect(events.filter((event) => event.data?.limit === "ip")).toHaveLength(1);
    // The oldest window, the one of 192.0.2.1, was the one given up: that key starts afresh.
    expect((await session("192.0.2.1")).ok).toBe(true);
    // And the key that went in last is still there with its count, not the oldest of the others.
    expect(limiter.sizes().sessions_per_ip).toBe(3);
  });

  it("keeps the windows of the keys that stay, in the order they started, and sweeps the expired ones from the front", async () => {
    limiter = createLimiter({ now, record, maxKeys: 1000 });
    await repeat(5, (i) => session(`192.0.2.${i}`));
    clock += 30 * MINUTE;
    await repeat(5, (i) => session(`192.0.3.${i}`));
    expect(limiter.sizes().sessions_per_ip).toBe(10);
    // The first five end 30 minutes before the others: a minute after they end, the next hit sweeps only them.
    clock += 31 * MINUTE;
    await session("192.0.4.1");
    expect(limiter.sizes().sessions_per_ip).toBe(6);
  });

  it("keeps at most 200,000 keys in a map by address, and gives up the oldest for a newcomer instead of refusing it", async () => {
    limiter = createLimiter({ now, record });
    for (let i = 0; i < 200_005; i++) await read(tenNet(i));
    expect(limiter.sizes().reads_per_ip).toBe(200_000);
    expect((await read("10.255.255.255")).ok).toBe(true);
  });

  it("never creates /64 keys once their /48 is exhausted", async () => {
    limiter = createLimiter({ now, record, maxKeys: 10_000 });
    const admissions = await repeat(700, (i) => session(v6(i)));
    expect(admissions.filter((admission) => admission.ok)).toHaveLength(500);
    expect(limiter.sizes().sessions_per_ip).toBe(500);
    // Another /48 still gets in.
    expect((await session("2001:db8:2::1")).ok).toBe(true);
  });
});

// A visitor of its own for each session unless the test says whose it is: the limits per session are the ones tried.
const visitors = new Map<string, string>();
const visitorOf = (conversationId: string) => {
  if (!visitors.has(conversationId)) visitors.set(conversationId, v4(visitors.size));
  return visitors.get(conversationId) as string;
};
const call = (conversationId: string, personalData = false, ids = bot, ip = visitorOf(conversationId)) => limiter.admitToolCall({ ip, conversationId, personalData, ...ids });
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

  it("puts no ceiling on a bot: 500 sessions of one bot each spend their own calls, personal ones included", async () => {
    for (let sessions = 0; sessions < 500; sessions++) {
      const conversation = randomUUID();
      expect(allOk(await repeat(5, () => call(conversation, true)))).toBe(true);
    }
    expect((await call(randomUUID(), true)).ok).toBe(true);
    expect(toolEvents()).toEqual([]);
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

  it("admits 500 calls an hour per IP across any number of sessions, and refuses the 501st of that IP only", async () => {
    const ip = "192.0.2.9";
    expect(allOk(await repeat(500, () => call(randomUUID(), false, bot, ip)))).toBe(true);
    expect(await call(randomUUID(), false, bot, ip)).toEqual({ ok: false, limit: "ip" });
    expect((await call(randomUUID(), false, bot, "192.0.2.10")).ok).toBe(true);
    // Refused, so nothing was spent at the session either: a fresh session of another IP is whole.
    clock += HOUR;
    expect((await call(randomUUID(), false, bot, ip)).ok).toBe(true);
  });

  it("admits 100 personal-data calls an hour per IP, and the calls that are not personal still fit under the 500", async () => {
    const ip = "192.0.2.9";
    expect(allOk(await repeat(100, () => call(randomUUID(), true, bot, ip)))).toBe(true);
    expect(await call(randomUUID(), true, bot, ip)).toEqual({ ok: false, limit: "personal_ip" });
    expect((await call(randomUUID(), false, bot, ip)).ok).toBe(true);
    expect(toolEvents().map((event) => event.data)).toEqual([{ limit: "personal_ip" }]);
  });

  it("counts an IPv6 visitor by /64 and by /48: 2,500 calls and 500 personal-data calls an hour for the whole /48", async () => {
    // Each call from another /64 of the same /48, so only the /48 tier can refuse.
    expect(allOk(await repeat(2500, (i) => call(randomUUID(), false, bot, v6(i))))).toBe(true);
    expect(await call(randomUUID(), false, bot, v6(2500))).toEqual({ ok: false, limit: "ip" });
    expect((await call(randomUUID(), false, bot, "2001:db8:2::1")).ok).toBe(true);

    clock += HOUR;
    expect(allOk(await repeat(500, (i) => call(randomUUID(), true, bot, v6(i))))).toBe(true);
    expect(await call(randomUUID(), true, bot, v6(500))).toEqual({ ok: false, limit: "personal_ip" });
  });

  it("records the personal window apart from the session's", async () => {
    const conversation = randomUUID();
    await repeat(6, () => call(conversation, true));
    expect(toolEvents().map((event) => event.data)).toEqual([{ limit: "personal" }]);
  });
});

describe("events", () => {
  it("records the first rejection of each key and window, with ids only", async () => {
    await repeat(100, () => session("192.0.2.1"));
    await repeat(3, () => session("192.0.2.1"));
    expect(events).toEqual([
      { level: "warn", code: "conversations.rate_limited", clientId: client, subjectType: "bot", subjectId: "bot_1", data: { limit: "ip" } },
    ]);
    expect(JSON.stringify(events)).not.toContain("192.0.2");

    clock += HOUR;
    await repeat(101, () => session("192.0.2.1"));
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
    await repeat(100, () => session("192.0.2.1"));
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
    await repeat(100, () => admitSession({ ip: "192.0.2.1", ...bot }));
    expect((await admitSession({ ip: "192.0.2.1", ...bot })).ok).toBe(false);
    resetLimits({ now, record });
    expect((await admitSession({ ip: "192.0.2.1", ...bot })).ok).toBe(true);
    resetLimits();
  });
});
