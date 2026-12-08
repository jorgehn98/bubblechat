import { isIP } from "node:net";

import { z } from "zod";

import { safeErrorCode } from "@/platform/db";
import { record as recordEvent, type EventInput } from "@/platform/events";
import { idSchema, parseRecord } from "@/platform/events/codes";

// In-memory limits: BubbleChat runs a single replica (CNV-D5). Counters reset
// when the process restarts; moving them to Postgres is the path if it scales.

export type RateLimit = "ip" | "session" | "bot";

export type Admission =
  | { ok: true; release(): void }
  | { ok: false; retryAfterSeconds: number; limit: RateLimit };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const SESSIONS_PER_IP = { max: 10, windowMs: HOUR };
const TURNS_PER_IP = { max: 120, windowMs: HOUR };
const TURNS_PER_SESSION = { max: 20, windowMs: 10 * MINUTE };
const TURNS_PER_BOT = { max: 1000, windowMs: HOUR };

// A second turn of a session while one is running gets this retry-after.
const IN_FLIGHT_RETRY_MS = 2_000;
// A turn not released by then is ignored, so a missed release cannot block a session for good.
const IN_FLIGHT_TTL_MS = 5 * MINUTE;

const MAX_KEYS = 50_000;
const FULL_RETRY_MS = MINUTE;
const SWEEP_INTERVAL_MS = MINUTE;
// While a map is full, each new key would scan it; once a second is enough.
const FULL_SWEEP_INTERVAL_MS = 1_000;

interface Window {
  count: number;
  resetAt: number;
  /** Whether a rejection in this window was already recorded as an event. */
  notified: boolean;
}

interface Block {
  limit: RateLimit;
  resetAt: number;
  /** The window that is exhausted; absent for a turn in flight or a full map, which record no event. */
  window?: Window;
}

/** Fixed windows per key, starting at the key's first hit. */
class Counter {
  private readonly windows = new Map<string, Window>();
  private lastSweep: number;
  private lastFullWarning = -Infinity;

  constructor(
    private readonly name: string,
    private readonly limit: RateLimit,
    private readonly rule: { max: number; windowMs: number },
    private readonly maxKeys: number,
    now: number,
  ) {
    this.lastSweep = now;
  }

  private live(key: string, now: number): Window | undefined {
    const window = this.windows.get(key);
    return window && window.resetAt > now ? window : undefined;
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
    this.lastSweep = now;
  }

  /** Why one more hit on the key would be rejected, or undefined if it fits. */
  check(key: string, now: number): Block | undefined {
    const window = this.live(key, now);
    if (window) return window.count >= this.rule.max ? { limit: this.limit, resetAt: window.resetAt, window } : undefined;
    // An expired window of the same key reuses its slot; only a new key needs room.
    if (this.windows.has(key) || this.windows.size < this.maxKeys) return undefined;
    if (now - this.lastSweep >= FULL_SWEEP_INTERVAL_MS) this.sweep(now);
    if (this.windows.size < this.maxKeys) return undefined;
    if (now - this.lastFullWarning >= SWEEP_INTERVAL_MS) {
      this.lastFullWarning = now;
      console.warn(`Rate limit map ${this.name} is full; new keys are rejected`);
    }
    return { limit: this.limit, resetAt: now + FULL_RETRY_MS };
  }

  hit(key: string, now: number): void {
    if (now - this.lastSweep >= SWEEP_INTERVAL_MS) this.sweep(now);
    const window = this.live(key, now);
    if (window) window.count += 1;
    else this.windows.set(key, { count: 1, resetAt: now + this.rule.windowMs, notified: false });
  }
}

/** The bucket of an IP: IPv4 as is, IPv6 by /64 (IPv4-mapped as IPv4), anything else `unknown`. */
export function ipKey(ip: string): string {
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return "unknown";
  const groups = ipv6Groups(ip);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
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

const sessionInputSchema = z.strictObject({ ip: z.string(), clientId: idSchema, botId: idSchema });
const turnInputSchema = sessionInputSchema.extend({ conversationId: z.uuid() });

export interface Limiter {
  /** Before opening a session: sessions per IP. A rejected request consumes nothing. */
  admitSession(input: { ip: string; clientId: string; botId: string }): Promise<Admission>;
  /**
   * Before a turn: turns per IP, per session and per bot, and one turn in
   * flight per session. Call `release()` when the turn ends, in a `finally`.
   */
  admitTurn(input: { ip: string; clientId: string; botId: string; conversationId: string }): Promise<Admission>;
}

export interface LimiterOptions {
  now?: () => number;
  record?: (event: EventInput) => Promise<unknown>;
  maxKeys?: number;
}

const noop = () => {};

export function createLimiter({ now = Date.now, record = recordEvent, maxKeys = MAX_KEYS }: LimiterOptions = {}): Limiter {
  const start = now();
  const sessionsPerIp = new Counter("sessions_per_ip", "ip", SESSIONS_PER_IP, maxKeys, start);
  const turnsPerIp = new Counter("turns_per_ip", "ip", TURNS_PER_IP, maxKeys, start);
  const turnsPerSession = new Counter("turns_per_session", "session", TURNS_PER_SESSION, maxKeys, start);
  const turnsPerBot = new Counter("turns_per_bot", "bot", TURNS_PER_BOT, maxKeys, start);
  // Conversation id -> when its lock stops counting. Bounded by the session counter, which every turn passes.
  const inFlight = new Map<string, number>();

  async function reject(blocks: Block[], at: number, attribution: { clientId: string; botId: string }): Promise<Admission> {
    const latest = blocks.reduce((a, b) => (b.resetAt > a.resetAt ? b : a));
    // Marked before any await, so concurrent rejections record each window once.
    const fresh = blocks.flatMap(({ window, limit }) => (window && !window.notified ? [{ window, limit }] : []));
    for (const { window } of fresh) window.notified = true;
    for (const { limit } of fresh) {
      const event = {
        level: "warn",
        code: "conversations.rate_limited",
        clientId: attribution.clientId,
        subjectType: "bot",
        subjectId: attribution.botId,
        data: { limit },
      } satisfies EventInput;
      try {
        await record(event);
      } catch (error) {
        console.error(`Could not record event ${event.code} for bot ${attribution.botId}: ${safeErrorCode(error)}`);
      }
    }
    return { ok: false, limit: latest.limit, retryAfterSeconds: Math.max(1, Math.ceil((latest.resetAt - at) / 1000)) };
  }

  /** Checks every counter first and hits them all only if every one fits. */
  function admit(hits: [Counter, string][], extra: Block[], at: number): Block[] {
    const blocks = [...hits.flatMap(([counter, key]) => counter.check(key, at) ?? []), ...extra];
    if (blocks.length === 0) for (const [counter, key] of hits) counter.hit(key, at);
    return blocks;
  }

  return {
    async admitSession(input) {
      const { ip, clientId, botId } = parseRecord(sessionInputSchema, input, "session admission");
      const at = now();
      const blocks = admit([[sessionsPerIp, ipKey(ip)]], [], at);
      return blocks.length === 0 ? { ok: true, release: noop } : reject(blocks, at, { clientId, botId });
    },

    async admitTurn(input) {
      const { ip, clientId, botId, conversationId } = parseRecord(turnInputSchema, input, "turn admission");
      const at = now();
      const lockedUntil = inFlight.get(conversationId);
      const running = lockedUntil !== undefined && lockedUntil > at;
      const blocks = admit(
        [
          [turnsPerIp, ipKey(ip)],
          [turnsPerSession, conversationId],
          [turnsPerBot, botId],
        ],
        running ? [{ limit: "session", resetAt: at + IN_FLIGHT_RETRY_MS }] : [],
        at,
      );
      if (blocks.length > 0) return reject(blocks, at, { clientId, botId });

      const lock = at + IN_FLIGHT_TTL_MS;
      inFlight.set(conversationId, lock);
      let released = false;
      return {
        ok: true,
        release() {
          if (released) return;
          released = true;
          // A later turn may hold the lock now if this one outlived its TTL.
          if (inFlight.get(conversationId) === lock) inFlight.delete(conversationId);
        },
      };
    },
  };
}

let shared = createLimiter();

export const admitSession: Limiter["admitSession"] = (input) => shared.admitSession(input);
export const admitTurn: Limiter["admitTurn"] = (input) => shared.admitTurn(input);

/** Test only: replaces the process-wide limiter, dropping every counter. */
export function resetLimits(options?: LimiterOptions): void {
  shared = createLimiter(options);
}