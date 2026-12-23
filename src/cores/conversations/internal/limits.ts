import { isIP } from "node:net";

import { z } from "zod";

import { safeErrorCode } from "@/platform/db";
import { record as recordEvent, type EventInput } from "@/platform/events";
import { idSchema, parseRecord } from "@/platform/events/codes";

import { clientIdSchema } from "./rules";

// In-memory limits: BubbleChat runs a single replica (CNV-D5). Counters reset
// when the process restarts; moving them to Postgres is the path if it scales.

export type RateLimit = "ip" | "session";

/** What `admitToolCall` can refuse on: the session's calls or its personal-data calls, or the IP's (and its /48's) calls or personal-data calls. */
export type ToolRateLimit = "session" | "personal" | "ip" | "personal_ip";

export type ToolAdmission = { ok: true } | { ok: false; limit: ToolRateLimit };

export type Admission =
  | { ok: true; release(): void }
  | { ok: false; retryAfterSeconds: number; limit: RateLimit };

/** The session's one turn in flight. It lasts `IN_FLIGHT_TTL_MS` from the last `renew()`, so a turn with no time limit keeps it while it lives. */
export interface TurnLock {
  release(): void;
  renew(): void;
}

/** A turn's admission, with the lock it holds. */
export type TurnAdmission =
  | ({ ok: true } & TurnLock)
  | { ok: false; retryAfterSeconds: number; limit: RateLimit };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// Only limits per visitor (IP, network, session): a bot has no ceiling of its own, so a big site's visitors never
// take each other's turn (owner order of 2026-12-10). An IP is high because an office or a mobile carrier puts many
// visitors behind one (CGNAT).
const SESSIONS_PER_IP = { max: 100, windowMs: HOUR };
// One IPv6 holder usually gets a whole /48: without this tier, rotating /64s
// inside it would get 100 sessions each and fill the /64 map for everyone.
const SESSIONS_PER_NET48 = { max: 500, windowMs: HOUR };
const TURNS_PER_IP = { max: 1000, windowMs: HOUR };
const TURNS_PER_NET48 = { max: 5000, windowMs: HOUR };
const TURNS_PER_SESSION = { max: 20, windowMs: 10 * MINUTE };
// Cheap reads (config, history) carry no client attribution, so they get their own IP tiers.
const READS_PER_IP = { max: 6000, windowMs: HOUR };
const READS_PER_NET48 = { max: 30_000, windowMs: HOUR };
// Calls that can have effects outside (external tools and save_contact). Personal-data tools could be used to send
// emails to arbitrary addresses through the client's own flow, so they get a tighter sub-limit of the session's.
const TOOL_CALLS_PER_SESSION = { max: 15, windowMs: HOUR };
const PERSONAL_TOOL_CALLS_PER_SESSION = { max: 5, windowMs: HOUR };
// The same calls per IP and per /48, because a visitor opens a session after another (100 an hour per IP): without these, the
// session's limits would add up to 1,500 calls and 500 personal-data ones an hour per IP (owner order of 2026-12-10).
const TOOL_CALLS_PER_IP = { max: 500, windowMs: HOUR };
const TOOL_CALLS_PER_NET48 = { max: 2500, windowMs: HOUR };
const PERSONAL_TOOL_CALLS_PER_IP = { max: 100, windowMs: HOUR };
const PERSONAL_TOOL_CALLS_PER_NET48 = { max: 500, windowMs: HOUR };

// A second turn of a session while one is running gets this retry-after.
const IN_FLIGHT_RETRY_MS = 2_000;
// A turn that neither released nor renewed its lock by then is ignored, so a missed release cannot block a session for good.
// A turn has no time limit (AGT-D4): it renews the lock while it runs, well within this time.
const IN_FLIGHT_TTL_MS = 5 * MINUTE;

// Keys a counter holds. Past it the oldest window goes to make room, so a new visitor is never refused for lack of room.
// A key costs about 120 bytes to 190 bytes with its window (measured, CNV-D5): the maps by session (UUID keys) may
// hold a million, and the ones by IP or /48, which an attacker can fill without a session, 200,000.
export const MAX_SESSION_KEYS = 1_000_000;
export const MAX_IP_KEYS = 200_000;
const SWEEP_INTERVAL_MS = MINUTE;

interface Window {
  count: number;
  resetAt: number;
  /** Whether a rejection in this window was already recorded as an event. */
  notified: boolean;
}

interface Block<L extends string = RateLimit> {
  limit: L;
  resetAt: number;
  /** The window that is exhausted; absent for a turn in flight, which records no event. */
  window?: Window;
}

/**
 * Fixed windows per key, starting at the key's first hit. The map keeps them in the order they started, which is the
 * order they end (every key of a counter has the same window), so sweeping and making room both take from the front.
 */
class Counter<L extends string = RateLimit> {
  private readonly windows = new Map<string, Window>();
  private lastSweep: number;

  constructor(
    readonly name: string,
    private readonly limit: L,
    private readonly rule: { max: number; windowMs: number },
    private readonly maxKeys: number,
    now: number,
  ) {
    this.lastSweep = now;
  }

  get size(): number {
    return this.windows.size;
  }

  private live(key: string, now: number): Window | undefined {
    const window = this.windows.get(key);
    return window && window.resetAt > now ? window : undefined;
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt > now) break;
      this.windows.delete(key);
    }
    this.lastSweep = now;
  }

  /** Why one more hit on the key would be rejected, or undefined if it fits. */
  check(key: string, now: number): Block<L> | undefined {
    const window = this.live(key, now);
    return window && window.count >= this.rule.max ? { limit: this.limit, resetAt: window.resetAt, window } : undefined;
  }

  hit(key: string, now: number): void {
    if (now - this.lastSweep >= SWEEP_INTERVAL_MS) this.sweep(now);
    const window = this.live(key, now);
    if (window) {
      window.count += 1;
      return;
    }
    // Delete first, so the key's new window goes to the end, where the newest are.
    this.windows.delete(key);
    // A full map gives up its oldest window, which ends soonest, instead of refusing the newcomer.
    if (this.windows.size >= this.maxKeys) {
      const [oldest] = this.windows.keys();
      if (oldest !== undefined) this.windows.delete(oldest);
    }
    this.windows.set(key, { count: 1, resetAt: now + this.rule.windowMs, notified: false });
  }
}

export interface IpBuckets {
  /** IPv4 as is, IPv6 by /64 (IPv4-mapped as IPv4), anything else `unknown`. */
  ip: string;
  /** The /48 of an IPv6 address; IPv4 and `unknown` have no second tier. */
  net48?: string;
}

export function ipBuckets(ip: string): IpBuckets {
  const version = isIP(ip);
  if (version === 4) return { ip };
  if (version !== 6) return { ip: "unknown" };
  const groups = ipv6Groups(ip);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [high = 0, low = 0] = groups.slice(6);
    return { ip: [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".") };
  }
  const hex = groups.map((group) => group.toString(16));
  return { ip: `${hex.slice(0, 4).join(":")}::/64`, net48: `${hex.slice(0, 3).join(":")}::/48` };
}

const parts = (text: string) => (text ? text.split(":") : []);

/** The eight 16-bit groups of an address that isIP already accepted as IPv6. */
function ipv6Groups(ip: string): number[] {
  let address = ip.split("%")[0] ?? "";
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    address = `${address.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = address.split("::");
  const groups =
    tail === undefined
      ? parts(head)
      : [...parts(head), ...Array<string>(8 - parts(head).length - parts(tail).length).fill("0"), ...parts(tail)];
  return groups.map((group) => Number.parseInt(group, 16));
}

const readInputSchema = z.strictObject({ ip: z.string() });
const sessionInputSchema = z.strictObject({ ip: z.string(), clientId: clientIdSchema, botId: idSchema });
const turnInputSchema = sessionInputSchema.extend({ conversationId: z.uuid() });
const toolCallInputSchema = turnInputSchema.extend({ personalData: z.boolean() });

export interface Limiter {
  /** Before opening a session: sessions per IP and per IPv6 /48. A rejected request consumes nothing. */
  admitSession(input: { ip: string; clientId: string; botId: string }): Promise<Admission>;
  /**
   * Before a turn: turns per IP, per IPv6 /48 and per session, and
   * one turn in flight per session. Call `release()` when the turn ends, in a `finally`, and `renew()` at least every
   * minute while it runs: a lock that is not renewed stops counting after 5 minutes.
   * With the `lock` that `lockTurn` gave, only the counters are checked; a refusal leaves it to the caller to release.
   */
  admitTurn(input: { ip: string; clientId: string; botId: string; conversationId: string; lock?: TurnLock | undefined }): Promise<TurnAdmission>;
  /** Takes the session's turn in flight without spending any counter, or null if there is one already. */
  lockTurn(conversationId: string): TurnLock | null;
  /**
   * Before a cheap read (the widget's config and history): reads per IP and per IPv6 /48.
   * There is no client attribution, so a rejection records no event, and nothing to release.
   */
  admitRead(input: { ip: string }): Promise<Admission>;
  /**
   * Before a tool call that may have effects outside (an external tool or `save_contact`): calls per session
   * and hour, of them the personal-data ones, and the same per IP and per IPv6 /48. Every counter is checked first and
   * all are hit only if all fit; the reservation is never given back. The first refusal of each window records
   * `conversations.tool_rate_limited`.
   */
  admitToolCall(input: { ip: string; clientId: string; botId: string; conversationId: string; personalData: boolean }): Promise<ToolAdmission>;
}

/** Test only: the number of keys each map holds. */
export interface TestLimiter extends Limiter {
  sizes(): Record<string, number>;
}

export interface LimiterOptions {
  now?: () => number;
  /** Records an event; like platform `record`, a failed write returns false and only invalid input throws. */
  record?: (event: EventInput) => Promise<unknown>;
  /** Keys of every map, instead of the two ceilings of each kind (for tests). */
  maxKeys?: number;
}

const noop = () => {};

type Hit<L extends string = RateLimit> = [Counter<L>, string];

const ipHits = <L extends string>(ip: string, perIp: Counter<L>, perNet48: Counter<L>): Hit<L>[] => {
  const buckets = ipBuckets(ip);
  return buckets.net48 === undefined ? [[perIp, buckets.ip]] : [[perIp, buckets.ip], [perNet48, buckets.net48]];
};

/**
 * Checks every counter first and hits them all only if every one fits. So an
 * exhausted /48 or bot never adds keys to the narrower maps.
 */
function admit<L extends string>(hits: Hit<L>[], extra: Block<L>[], at: number): Block<L>[] {
  const blocks = [...hits.flatMap(([counter, key]) => counter.check(key, at) ?? []), ...extra];
  if (blocks.length === 0) for (const [counter, key] of hits) counter.hit(key, at);
  return blocks;
}

export function createLimiter({ now = Date.now, record = recordEvent, maxKeys }: LimiterOptions = {}): TestLimiter {
  const start = now();
  // The maps keyed by a session, and those keyed by a network address.
  const newCounter = <L extends string>(name: string, limit: L, rule: { max: number; windowMs: number }, keys: number = MAX_IP_KEYS) =>
    new Counter<L>(name, limit, rule, maxKeys ?? keys, start);
  const sessionsPerIp = newCounter("sessions_per_ip", "ip", SESSIONS_PER_IP);
  const sessionsPerNet48 = newCounter("sessions_per_net48", "ip", SESSIONS_PER_NET48);
  const turnsPerIp = newCounter("turns_per_ip", "ip", TURNS_PER_IP);
  const turnsPerNet48 = newCounter("turns_per_net48", "ip", TURNS_PER_NET48);
  const turnsPerSession = newCounter("turns_per_session", "session", TURNS_PER_SESSION, MAX_SESSION_KEYS);
  const readsPerIp = newCounter("reads_per_ip", "ip", READS_PER_IP);
  const readsPerNet48 = newCounter("reads_per_net48", "ip", READS_PER_NET48);
  const toolCallsPerSession = newCounter("tool_calls_per_session", "session", TOOL_CALLS_PER_SESSION, MAX_SESSION_KEYS);
  const personalToolCallsPerSession = newCounter("personal_tool_calls_per_session", "personal", PERSONAL_TOOL_CALLS_PER_SESSION, MAX_SESSION_KEYS);
  const toolCallsPerIp = newCounter("tool_calls_per_ip", "ip", TOOL_CALLS_PER_IP);
  const toolCallsPerNet48 = newCounter("tool_calls_per_net48", "ip", TOOL_CALLS_PER_NET48);
  const personalToolCallsPerIp = newCounter("personal_tool_calls_per_ip", "personal_ip", PERSONAL_TOOL_CALLS_PER_IP);
  const personalToolCallsPerNet48 = newCounter("personal_tool_calls_per_net48", "personal_ip", PERSONAL_TOOL_CALLS_PER_NET48);
  const counters: Counter<string>[] = [
    sessionsPerIp,
    sessionsPerNet48,
    turnsPerIp,
    turnsPerNet48,
    turnsPerSession,
    readsPerIp,
    readsPerNet48,
    toolCallsPerSession,
    personalToolCallsPerSession,
    toolCallsPerIp,
    toolCallsPerNet48,
    personalToolCallsPerIp,
    personalToolCallsPerNet48,
  ];

  // Conversation id -> its lock, which stops counting at `until`. Expired locks are swept
  // every minute, so it holds about the turns running or admitted in the last few minutes.
  const inFlight = new Map<string, { until: number }>();
  let lastInFlightSweep = start;
  const sweepInFlight = (at: number) => {
    if (at - lastInFlightSweep < SWEEP_INTERVAL_MS) return;
    for (const [conversationId, lock] of inFlight) if (lock.until <= at) inFlight.delete(conversationId);
    lastInFlightSweep = at;
  };
  const isRunning = (conversationId: string, at: number) => (inFlight.get(conversationId)?.until ?? 0) > at;
  const take = (conversationId: string, at: number): TurnLock => {
    const lock = { until: at + IN_FLIGHT_TTL_MS };
    inFlight.set(conversationId, lock);
    let released = false;
    return {
      renew() {
        // Not after a release, nor if a later turn holds the lock now because this one outlived its TTL.
        if (!released && inFlight.get(conversationId) === lock) lock.until = now() + IN_FLIGHT_TTL_MS;
      },
      release() {
        if (released) return;
        released = true;
        // A later turn may hold the lock now if this one outlived its TTL.
        if (inFlight.get(conversationId) === lock) inFlight.delete(conversationId);
      },
    };
  };

  /** Records one event per window that has none yet for its rejections. */
  async function notify(blocks: Block<string>[], attribution: { clientId: string; botId: string }, code: "conversations.rate_limited" | "conversations.tool_rate_limited"): Promise<void> {
    // Marked before any await, so concurrent rejections record each window once.
    const fresh = blocks.flatMap(({ window, limit }) => (window && !window.notified ? [{ window, limit }] : []));
    for (const { window } of fresh) window.notified = true;
    for (const { limit } of fresh) {
      const event = {
        level: "warn",
        code,
        clientId: attribution.clientId,
        subjectType: "bot",
        subjectId: attribution.botId,
        data: { limit },
      } satisfies EventInput;
      try {
        await record(event);
      } catch (error) {
        // record() reports a failed write by returning false; it only throws on invalid input.
        console.error(`Event ${event.code} for bot ${attribution.botId} was invalid: ${safeErrorCode(error)}`);
      }
    }
  }

  async function reject(blocks: Block[], at: number, attribution: { clientId: string; botId: string }): Promise<Extract<Admission, { ok: false }>> {
    const latest = blocks.reduce((a, b) => (b.resetAt > a.resetAt ? b : a));
    await notify(blocks, attribution, "conversations.rate_limited");
    return { ok: false, limit: latest.limit, retryAfterSeconds: Math.max(1, Math.ceil((latest.resetAt - at) / 1000)) };
  }

  return {
    async admitSession(input) {
      const { ip, clientId, botId } = parseRecord(sessionInputSchema, input, "session admission");
      const at = now();
      const blocks = admit(ipHits(ip, sessionsPerIp, sessionsPerNet48), [], at);
      return blocks.length === 0 ? { ok: true, release: noop } : reject(blocks, at, { clientId, botId });
    },

    async admitTurn({ lock, ...input }) {
      const { ip, clientId, botId, conversationId } = parseRecord(turnInputSchema, input, "turn admission");
      const at = now();
      sweepInFlight(at);
      const running = lock === undefined && isRunning(conversationId, at);
      const blocks = admit(
        [...ipHits(ip, turnsPerIp, turnsPerNet48), [turnsPerSession, conversationId]],
        running ? [{ limit: "session", resetAt: at + IN_FLIGHT_RETRY_MS }] : [],
        at,
      );
      if (blocks.length > 0) return reject(blocks, at, { clientId, botId });
      return { ok: true, ...(lock ?? take(conversationId, at)) };
    },

    lockTurn(conversationId) {
      const at = now();
      sweepInFlight(at);
      return isRunning(conversationId, at) ? null : take(conversationId, at);
    },

    async admitRead(input) {
      const { ip } = parseRecord(readInputSchema, input, "read admission");
      const at = now();
      const blocks = admit(ipHits(ip, readsPerIp, readsPerNet48), [], at);
      if (blocks.length === 0) return { ok: true, release: noop };
      const latest = blocks.reduce((a, b) => (b.resetAt > a.resetAt ? b : a));
      return { ok: false, limit: latest.limit, retryAfterSeconds: Math.max(1, Math.ceil((latest.resetAt - at) / 1000)) };
    },

    async admitToolCall(input) {
      const { ip, clientId, botId, conversationId, personalData } = parseRecord(toolCallInputSchema, input, "tool call admission");
      const at = now();
      const hits: Hit<ToolRateLimit>[] = [
        [toolCallsPerSession, conversationId],
        ...ipHits<ToolRateLimit>(ip, toolCallsPerIp, toolCallsPerNet48),
        ...(personalData
          ? [[personalToolCallsPerSession, conversationId] as Hit<ToolRateLimit>, ...ipHits<ToolRateLimit>(ip, personalToolCallsPerIp, personalToolCallsPerNet48)]
          : []),
      ];
      const blocks = admit(hits, [], at);
      const [first] = blocks;
      if (first === undefined) return { ok: true };
      await notify(blocks, { clientId, botId }, "conversations.tool_rate_limited");
      return { ok: false, limit: first.limit };
    },

    sizes() {
      return { ...Object.fromEntries(counters.map((c) => [c.name, c.size])), in_flight: inFlight.size };
    },
  };
}

let shared: Limiter = createLimiter();

export const admitSession: Limiter["admitSession"] = (input) => shared.admitSession(input);
export const admitTurn: Limiter["admitTurn"] = (input) => shared.admitTurn(input);
export const lockTurn: Limiter["lockTurn"] = (conversationId) => shared.lockTurn(conversationId);
export const admitRead: Limiter["admitRead"] = (input) => shared.admitRead(input);
export const admitToolCall: Limiter["admitToolCall"] = (input) => shared.admitToolCall(input);

/** Test only: replaces the process-wide limiter, dropping every counter. */
export function resetLimits(options?: LimiterOptions): void {
  shared = createLimiter(options);
}
