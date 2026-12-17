import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import { updateAppearance } from "@/cores/appearances";
import { setAdminStatus } from "@/cores/bots";
import { countConversations } from "@/cores/conversations";
import { settleCallJob } from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { GET as configGet } from "./config/route";
import { GET as historyGet } from "./history/route";
import { POST as persistencePost } from "./persistence/route";
import { POST as sessionPost } from "./session/route";
import { admin, answerWith, freshIp, ORIGIN, readBody, seed, startFakeModel, widgetRequest, type FakeModel, type Seeded } from "./_lib/test-kit";
import { POST as turnPost } from "./turn/route";

// The «Probar» view of the panel (decision 0019): the panel's origin is served only with a panel session whose user
// may see the appearance, and what it opens is a test conversation. getScope is replaced by a table of fake session
// cookies; reading a real cookie is access's own test (sign-in.int.test.ts).
const sessions = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/cores/access", async (importOriginal) => ({
  ...(await importOriginal<typeof access>()),
  getScope: async (headers: Headers) => {
    const cookie = /(?:^|;\s*)bubblechat\.session_token=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
    const scope = cookie === undefined ? undefined : sessions.get(cookie);
    return scope === undefined ? { status: "anonymous" } : { status: "ok", scope, account: { name: "Tester", email: "tester@example.test" } };
  },
}));

/** BUBBLECHAT_PUBLIC_URL of the integration tests (tests/integration/setup-env.ts). */
const PANEL = "http://localhost:3000";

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

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

/** A panel session cookie for `scope`. */
function signedIn(scope: Scope): string {
  const cookie = randomUUID();
  sessions.set(cookie, scope);
  return cookie;
}
const userOf = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

interface From {
  /** `null` sends no Origin header. Default: the panel's. */
  origin?: string | null;
  /** The panel session cookie, if any. */
  cookie?: string;
  /** What the browser says of the request's site. Default: same-origin. */
  site?: string | null;
  ip?: string;
}

const headersOf = ({ cookie, site = "same-origin" }: From): Record<string, string> => ({
  ...(cookie === undefined ? {} : { cookie: `bubblechat.session_token=${cookie}` }),
  ...(site === null ? {} : { "sec-fetch-site": site }),
});
const originOf = ({ origin = PANEL }: From) => origin ?? undefined;

const config = (appearanceId: string, from: From = {}) =>
  configGet(widgetRequest("GET", `config?a=${appearanceId}&lang=es`, { origin: originOf(from), ip: from.ip ?? freshIp(), headers: headersOf(from) }));
const session = (appearanceId: string, from: From = {}) =>
  sessionPost(widgetRequest("POST", "session", { origin: originOf(from), ip: from.ip ?? freshIp(), headers: headersOf(from), body: { appearanceId, language: "es" } }));
const history = (token: string, from: From = {}) =>
  historyGet(widgetRequest("GET", "history", { origin: originOf(from), ip: from.ip ?? freshIp(), headers: headersOf(from), token }));
const turn = (token: string, text: string, from: From = {}) =>
  turnPost(widgetRequest("POST", "turn", { origin: originOf(from), ip: from.ip ?? freshIp(), headers: headersOf(from), token, body: { text, language: "es" } }));
const persistence = (token: string, body: unknown, from: From = {}) =>
  persistencePost(widgetRequest("POST", "persistence", { origin: originOf(from), ip: from.ip ?? freshIp(), headers: headersOf(from), token, body }));

async function tokenOf(response: Response): Promise<string> {
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  expect(token).toBeTypeOf("string");
  return token;
}

const testFlags = async (appearanceId: string) =>
  (await rows<{ test: boolean }>(sql`select test from cnv_conversations where appearance_id = ${appearanceId} order by created_at`)).map((row) => row.test);

const denied = { error: { code: "origin_denied" } };

/** The whole answer a caller can read: status, body and the headers that differ by case. */
async function answerOf(response: Response) {
  return {
    status: response.status,
    body: await response.json(),
    cors: response.headers.get("access-control-allow-origin"),
    vary: response.headers.get("vary"),
  };
}

describe("the panel's origin", () => {
  it("is never a site's: without a panel session it gets the 403 of a foreign origin, even when an appearance lists localhost", async () => {
    // http://localhost is a site origin outside production when the appearance lists it (APP-D3); the panel's is not.
    const { appearanceId } = await seed({ domains: ["acme.example", "localhost"] });
    const unknownCookie = randomUUID();
    for (const from of [{}, { cookie: unknownCookie }, { origin: null }]) {
      for (const response of [await config(appearanceId, from), await session(appearanceId, from)]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual(denied);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
      }
    }
    expect(await testFlags(appearanceId)).toEqual([]);
  });

  it("serves the admin and the client's own users, as a test conversation", async () => {
    const seeded = await seed();
    const asAdmin = signedIn(admin);
    const asOwner = signedIn(userOf(seeded.clientId));

    const configured = await config(seeded.appearanceId, { cookie: asOwner });
    expect(configured.status).toBe(200);
    expect(await configured.json()).toMatchObject({ appearanceId: seeded.appearanceId, status: { state: "active" } });
    // A browser sends no Origin on a same-origin GET: Sec-Fetch-Site tells it.
    expect((await config(seeded.appearanceId, { cookie: asAdmin, origin: null })).status).toBe(200);

    await tokenOf(await session(seeded.appearanceId, { cookie: asAdmin }));
    await tokenOf(await session(seeded.appearanceId, { cookie: asOwner }));
    expect(await testFlags(seeded.appearanceId)).toEqual([true, true]);

    // The same appearance from its site is still a visitor's.
    await tokenOf(await session(seeded.appearanceId, { origin: ORIGIN, site: "cross-site" }));
    expect(await testFlags(seeded.appearanceId)).toEqual([true, true, false]);
  });

  it("never offers conversation persistence, refuses to extend a test session and keeps its 24-hour token", async () => {
    const seeded = await seed();
    await updateAppearance(admin, seeded.appearanceId, { conversationPersistence: true });
    const cookie = signedIn(admin);
    const configured = (await (await config(seeded.appearanceId, { cookie })).json()) as Record<string, unknown>;
    expect(configured).not.toHaveProperty("conversationPersistence");
    const before = Date.now();
    const response = await session(seeded.appearanceId, { cookie });
    const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string };
    const span = new Date(expiresAt).getTime() - before;
    expect(span).toBeGreaterThan(24 * 3_600_000 - 5_000);
    expect(span).toBeLessThan(24 * 3_600_000 + 5_000);

    for (const remember of [true, false]) {
      const panelTry = await persistence(token, { remember }, { cookie });
      expect(panelTry.status).toBe(403);
      expect(await panelTry.json()).toEqual({ error: { code: "forbidden" } });
      expect(panelTry.headers.get("access-control-allow-origin")).toBe(PANEL);
    }
    const fromSite = await persistence(token, { remember: true }, { origin: ORIGIN, site: "cross-site" });
    expect(fromSite.status).toBe(401);
    expect(await fromSite.json()).toEqual({ error: { code: "unauthorized" } });
    const [row] = await rows<{ expires_at: string }>(sql`select expires_at from cnv_conversations where appearance_id = ${seeded.appearanceId}`);
    expect(new Date(row!.expires_at).toISOString()).toBe(expiresAt);
  });

  it("takes the panel's Origin without Sec-Fetch-Site (an old browser, a client that is not one) as the panel's: the session decides", async () => {
    const seeded = await seed();
    const cookie = signedIn(userOf(seeded.clientId));
    expect((await config(seeded.appearanceId, { cookie, site: null })).status).toBe(200);
    await tokenOf(await session(seeded.appearanceId, { cookie, site: null }));
    expect(await testFlags(seeded.appearanceId)).toEqual([true]);
    for (const response of [await config(seeded.appearanceId, { site: null }), await session(seeded.appearanceId, { site: null })]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual(denied);
    }
    expect(await testFlags(seeded.appearanceId)).toEqual([true]);
  });

  it("answers a client user who names another client's appearance exactly like an unknown one", async () => {
    const [mine, theirs] = [await seed(), await seed()];
    const cookie = signedIn(userOf(mine.clientId));
    for (const ask of [config, session]) {
      const foreign = await answerOf(await ask(theirs.appearanceId, { cookie }));
      expect(foreign).toEqual(await answerOf(await ask(randomUUID(), { cookie })));
      expect(foreign).toEqual(await answerOf(await ask("not-a-uuid", { cookie })));
      expect(foreign).toMatchObject({ status: 403, body: denied, cors: null });
    }
    expect(await testFlags(theirs.appearanceId)).toEqual([]);
  });

  it("refuses a foreign origin that carries the panel cookie, and a cross-site request dressed as the panel's", async () => {
    const { appearanceId } = await seed();
    const cookie = signedIn(admin);
    const refusals = [
      // Another site: whatever cookie it carries, it is judged by the appearance's domains.
      { origin: "https://evil.example", cookie, site: "cross-site" },
      // The panel's Origin on a request the browser says is not same-origin: forged, or a proxy rewriting it.
      { cookie, site: "cross-site" },
      { cookie, site: "same-site" },
      // No Origin and not same-origin: a navigation, an <img>, a form of another site.
      { origin: null, cookie, site: "cross-site" },
      { origin: null, cookie, site: null },
    ];
    for (const from of refusals) {
      for (const response of [await config(appearanceId, from), await session(appearanceId, from)]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual(denied);
      }
    }
    expect(await testFlags(appearanceId)).toEqual([]);
  });
});

/** An appearance with a test session opened by the admin in the panel and a visitor's session opened on its site. */
async function opened(): Promise<Seeded & { test: string; site: string }> {
  const seeded = await seed();
  const test = await tokenOf(await session(seeded.appearanceId, { cookie: signedIn(admin) }));
  const site = await tokenOf(await session(seeded.appearanceId, { origin: ORIGIN, site: "cross-site" }));
  return { ...seeded, test, site };
}

describe("the token of a test session", () => {
  it("works only from the panel, for a user who may see the appearance", async () => {
    const seeded = await opened();
    const other = await seed();
    expect((await history(seeded.test, { cookie: signedIn(admin) })).status).toBe(200);
    expect((await history(seeded.test, { cookie: signedIn(userOf(seeded.clientId)), origin: null })).status).toBe(200);
    const refused = [
      // On the site that embeds the appearance, which authorizes that origin.
      history(seeded.test, { origin: ORIGIN, site: "cross-site" }),
      // In the panel, without a session or with another client's user.
      history(seeded.test, {}),
      history(seeded.test, { cookie: signedIn(userOf(other.clientId)) }),
      turn(seeded.test, "hola", { origin: ORIGIN, site: "cross-site" }),
      turn(seeded.test, "hola", { cookie: signedIn(userOf(other.clientId)) }),
    ];
    for (const response of await Promise.all(refused)) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: "unauthorized" } });
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("and a site's token is worthless in the panel, even for the admin", async () => {
    const seeded = await opened();
    const cookie = signedIn(admin);
    expect((await history(seeded.site, { cookie })).status).toBe(401);
    expect((await turn(seeded.site, "hola", { cookie })).status).toBe(401);
    expect((await history(seeded.site, { origin: ORIGIN, site: "cross-site" })).status).toBe(200);
  });
});

describe("a turn in the test view", () => {
  it("streams the real answer, is stored as a test, bills the model call to the client and counts in no figure", async () => {
    fake.requests.length = 0;
    fake.answer = answerWith(["Abrimos ", "a las 10."]);
    const seeded = await seed();
    const cookie = signedIn(userOf(seeded.clientId));
    const token = await tokenOf(await session(seeded.appearanceId, { cookie }));

    const response = await turn(token, "¿A qué hora abrís?", { cookie });
    expect(response.status).toBe(200);
    expect(await readBody(response)).toEqual({ text: "Abrimos a las 10." });

    const [conversation] = await rows<{ id: string; test: boolean }>(sql`select id, test from cnv_conversations where appearance_id = ${seeded.appearanceId}`);
    expect(conversation?.test).toBe(true);
    // Real spend on the client's account: the call is recorded for the client, bot and conversation like a visitor's.
    expect(await rows(sql`select client_id, bot_id, conversation_id, purpose from mdl_calls where bot_id = ${seeded.botId}`)).toEqual([
      { client_id: seeded.clientId, bot_id: seeded.botId, conversation_id: conversation?.id, purpose: "chat" },
    ]);
    expect(await countConversations(admin, { by: "bot", since: new Date(Date.now() - 3_600_000), ids: [seeded.botId] })).toEqual({});
  });

  it("shows the bot's status like a visitor sees it", async () => {
    const seeded = await seed();
    await setAdminStatus(admin, seeded.botId, "paused");
    const cookie = signedIn(admin);
    expect(await (await config(seeded.appearanceId, { cookie })).json()).toMatchObject({ status: { state: "paused" } });
    expect(await (await session(seeded.appearanceId, { cookie })).json()).toMatchObject({ token: null, status: { state: "paused" } });
  });

  it("keeps the visitors' limits: the 101st session of an IP in the hour is refused", async () => {
    const seeded = await seed();
    const cookie = signedIn(admin);
    const ip = freshIp();
    for (let i = 0; i < 100; i++) await tokenOf(await session(seeded.appearanceId, { cookie, ip }));
    const refused = await session(seeded.appearanceId, { cookie, ip });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: { code: "rate_limited" } });
  });
});