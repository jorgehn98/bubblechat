import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { conversationPersistenceOf, defaultTexts, updateAppearance } from "@/cores/appearances";
import { createBot, setAdminStatus, setBotLanguages } from "@/cores/bots";
import { archiveClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";

import { GET as configGet, OPTIONS as configOptions } from "./config/route";
import { GET as historyGet, OPTIONS as historyOptions } from "./history/route";
import { GET as unknownGet, POST as unknownPost } from "./[[...path]]/route";
import { OPTIONS as persistenceOptions, POST as persistencePost } from "./persistence/route";
import { OPTIONS as sessionOptions, POST as sessionPost } from "./session/route";
import { answerWith, admin, freshIp, ORIGIN, readBody, seed, startFakeModel, widgetRequest, type FakeModel } from "./_lib/test-kit";
import { OPTIONS as turnOptions, POST as turnPost } from "./turn/route";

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

/** `origin: null` sends no Origin header; leaving it out sends the allowed one. */
interface Options {
  origin?: string | null;
  ip?: string;
}
const originOf = ({ origin = ORIGIN }: Options) => origin ?? undefined;

const config = (appearanceId: string, options: Options & { lang?: string } = {}) =>
  configGet(widgetRequest("GET", `config?a=${appearanceId}&lang=${options.lang ?? "es"}`, { origin: originOf(options), ip: options.ip ?? freshIp() }));

const session = (body: unknown, options: Options = {}) =>
  sessionPost(widgetRequest("POST", "session", { origin: originOf(options), ip: options.ip ?? freshIp(), body }));

async function openToken(appearanceId: string, origin = ORIGIN): Promise<string> {
  const body = (await (await session({ appearanceId, language: "es" }, { origin })).json()) as { token: string };
  expect(body.token).toBeTypeOf("string");
  return body.token;
}

const history = (token: string | undefined, options: Options = {}) =>
  historyGet(widgetRequest("GET", "history", { origin: originOf(options), ip: options.ip ?? freshIp(), ...(token === undefined ? {} : { token }) }));

const persistence = (token: string | undefined, body: unknown, options: Options = {}) =>
  persistencePost(
    widgetRequest("POST", "persistence", { origin: originOf(options), ip: options.ip ?? freshIp(), ...(token === undefined ? {} : { token }), body }),
  );

const denied = { error: { code: "origin_denied" } };

/** The headers a response to an authorized origin must carry. */
function expectCors(response: Response, origin = ORIGIN) {
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  expect(response.headers.get("vary")).toBe("Origin");
  expect(response.headers.get("access-control-expose-headers")).toBe("Retry-After, X-BubbleChat-Message-Ref");
  expect(response.headers.get("access-control-allow-credentials")).toBeNull();
}

function expectNoCors(response: Response) {
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(response.headers.get("access-control-expose-headers")).toBeNull();
  expect(response.headers.get("access-control-allow-credentials")).toBeNull();
}

const behindProxy = (visitor: string) =>
  configGet(widgetRequest("GET", "config?a=not-a-uuid", { origin: ORIGIN, headers: { "x-forwarded-for": `${visitor}, 192.0.2.9` } }));

describe("GET /api/widget/config", () => {
  it("gives the public config with its status to an authorized origin, never cached", async () => {
    const { appearanceId, clientId, botId } = await seed();
    const response = await config(appearanceId, { lang: "en-GB" });
    expect(response.status).toBe(200);
    expectCors(response);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ appearanceId, language: "en", languages: ["es", "en"], brand: { name: "Acme" }, status: { state: "active" } });
    expect(body.status).not.toHaveProperty("message");
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`${clientId}|${botId}|acme.example|openai/gpt-x`));
  });

  it("includes conversationPersistence only when the appearance enables it", async () => {
    const { appearanceId } = await seed();
    const off = (await (await config(appearanceId)).json()) as Record<string, unknown>;
    expect(off).not.toHaveProperty("conversationPersistence");
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const on = (await (await config(appearanceId)).json()) as Record<string, unknown>;
    expect(on.conversationPersistence).toEqual({ days: 30 });
  });

  it("picks the first candidate of a list that fits the bot's languages, with its texts, else the bot's default", async () => {
    const { appearanceId, botId } = await seed();
    await setBotLanguages(admin, botId, { languages: ["es", "en", "fr"], defaultLanguage: "es" });
    const french = (await (await config(appearanceId, { lang: "fr-FR,en-US" })).json()) as Record<string, unknown>;
    const fr = defaultTexts().fr;
    expect(french).toMatchObject({
      language: "fr",
      languages: ["es", "en", "fr"],
      texts: { welcome: fr.welcome, aiNotice: fr.aiNotice, privacyFirstLayer: fr.privacy, launcherLabel: "Discutez avec nous" },
      status: { state: "active" },
    });
    await setBotLanguages(admin, botId, { languages: ["es", "en"], defaultLanguage: "en" });
    const fallback = (await (await config(appearanceId, { lang: "de,it" })).json()) as Record<string, unknown>;
    expect(fallback).toMatchObject({ language: "en", languages: ["en", "es"] });
    // More than 8 candidates, or a huge one, still answers.
    const crowded = await config(appearanceId, { lang: `${"x".repeat(300)},${"ja,".repeat(20)}es` });
    expect(crowded.status).toBe(200);
    expect(((await crowded.json()) as { language: string }).language).toBe("en");
  });

  it("gives the launcher label and the input placeholder the appearance set, and the defaults where it left them empty", async () => {
    const { appearanceId, botId } = await seed();
    await setBotLanguages(admin, botId, { languages: ["es", "en"], defaultLanguage: "es" });
    await updateAppearance(admin, appearanceId, { texts: { es: { launcherLabel: "Abrir el chat de Acme", inputPlaceholder: "Pregunta por tu pedido" } } });
    const spanish = (await (await config(appearanceId, { lang: "es" })).json()) as { texts: Record<string, unknown> };
    expect(spanish.texts).toMatchObject({ launcherLabel: "Abrir el chat de Acme", inputPlaceholder: "Pregunta por tu pedido" });
    const english = (await (await config(appearanceId, { lang: "en" })).json()) as { texts: Record<string, unknown> };
    expect(english.texts).toMatchObject({ launcherLabel: "Chat with us", inputPlaceholder: "Type your message…" });
  });

  it("fits a single language as before: the primary subtag, else the bot's default", async () => {
    const { appearanceId } = await seed();
    expect(((await (await config(appearanceId, { lang: "en-US" })).json()) as { language: string }).language).toBe("en");
    expect(((await (await config(appearanceId, { lang: "fr" })).json()) as { language: string }).language).toBe("es");
  });

  it("embeds the status of the moment, with the appearance's text in the fitted language", async () => {
    const { appearanceId, botId, clientId } = await seed();
    await setAdminStatus(admin, botId, "paused");
    const paused = (await (await config(appearanceId, { lang: "en" })).json()) as { status: unknown };
    expect(paused.status).toEqual({ state: "paused", message: "The assistant is paused right now. Please try again later." });
    await archiveClient(admin, clientId);
    const archived = (await (await config(appearanceId, { lang: "es" })).json()) as { status: { state: string } };
    expect(archived.status.state).toBe("unavailable");
  });

  it("answers the same 403 without CORS for no Origin, a foreign Origin, an unknown appearance and a malformed one", async () => {
    const { appearanceId } = await seed();
    const answers = await Promise.all([
      config(appearanceId, { origin: null }),
      config(appearanceId, { origin: "https://evil.example" }),
      config(appearanceId, { origin: "null" }),
      config(randomUUID()),
      config("not-a-uuid"),
      configGet(widgetRequest("GET", "config", { origin: ORIGIN, ip: freshIp() })),
    ]);
    for (const response of answers) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual(denied);
      expectNoCors(response);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("rejects the 6001st read of an IP in the hour, readable by the asking origin, with Retry-After", async () => {
    const ip = freshIp();
    for (let i = 0; i < 6000; i++) await config("not-a-uuid", { ip });
    const response = await config("not-a-uuid", { ip });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: "rate_limited" } });
    expectCors(response);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect(Number(response.headers.get("retry-after"))).toBeLessThanOrEqual(3600);
  });

  it("fails closed with a 500 when the client IP cannot be told", async () => {
    const { appearanceId } = await seed();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await configGet(widgetRequest("GET", `config?a=${appearanceId}`, { origin: ORIGIN }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
    } finally {
      logged.mockRestore();
    }
  });

  it("tells two visitors behind the same trusted proxy apart: one exhausting its reads does not limit the other", async () => {
    const [a, b] = [freshIp(), freshIp()];
    // 192.0.2.0/24 is the trusted proxy of the test environment: the visitor is the entry before it.
    for (let i = 0; i < 6000; i++) await behindProxy(a);
    expect((await behindProxy(a)).status).toBe(429);
    expect((await behindProxy(b)).status).toBe(403);
  });
});

describe("OPTIONS preflight", () => {
  it.each([
    ["config", configOptions],
    ["session", sessionOptions],
    ["history", historyOptions],
    ["turn", turnOptions],
  ])("answers %s with 204 and the headers of the contract, for any origin", async (path, handler) => {
    const response = await handler(widgetRequest("OPTIONS", path, { origin: "https://anything.example" }));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "https://anything.example",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type",
      "access-control-max-age": "600",
      vary: "Origin",
    });
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("answers a preflight without Origin with the 403 of every route", async () => {
    const response = await configOptions(widgetRequest("OPTIONS", "config"));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(denied);
    expectNoCors(response);
  });
});

describe("unknown routes", () => {
  it("answer 404 not_found in JSON for every method, without CORS", async () => {
    const get = unknownGet();
    const post = unknownPost();
    for (const response of [get, post]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: { code: "not_found" } });
      expectNoCors(response);
    }
  });
});

describe("POST /api/widget/session", () => {
  it("opens a session for the appearance's own client and bot, never the body's, in the fitted language", async () => {
    const { appearanceId, clientId, botId } = await seed();
    const other = await seed();
    const before = Date.now();
    const response = await session({ appearanceId, language: "en-GB", clientId: other.clientId, botId: other.botId });
    expect(response.status).toBe(200);
    expectCors(response);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { token: string; expiresAt: string; status: unknown };
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.status).toEqual({ state: "active" });
    expect(new Date(body.expiresAt).getTime() - before).toBeGreaterThan(24 * 3_600_000 - 5_000);
    expect(new Date(body.expiresAt).getTime() - before).toBeLessThan(24 * 3_600_000 + 5_000);
    expect(await rows(sql`select client_id, bot_id, appearance_id, language from cnv_conversations where appearance_id = ${appearanceId}`)).toEqual([
      { client_id: clientId, bot_id: botId, appearance_id: appearanceId, language: "en" },
    ]);
  });

  it("keeps 24 hours even when the appearance enables conversation persistence", async () => {
    const { appearanceId } = await seed();
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const before = Date.now();
    const body = (await (await session({ appearanceId, language: "es" })).json()) as { expiresAt: string };
    const span = new Date(body.expiresAt).getTime() - before;
    expect(span).toBeGreaterThan(24 * 3_600_000 - 5_000);
    expect(span).toBeLessThan(24 * 3_600_000 + 5_000);
  });

  it("stores the appearance's id, not the spelling the body used", async () => {
    const { appearanceId } = await seed();
    expect((await session({ appearanceId: appearanceId.toUpperCase(), language: "es" })).status).toBe(200);
    expect(await rows(sql`select appearance_id from cnv_conversations where appearance_id = ${appearanceId}`)).toHaveLength(1);
  });

  it("creates no session, and gives no token, for a paused bot, with the status to show", async () => {
    const { appearanceId, botId } = await seed();
    await setAdminStatus(admin, botId, "paused");
    const response = await session({ appearanceId, language: "en" });
    expect(response.status).toBe(200);
    expectCors(response);
    expect(await response.json()).toEqual({
      token: null,
      expiresAt: null,
      status: { state: "paused", message: "The assistant is paused right now. Please try again later." },
    });
    expect(await rows(sql`select 1 from cnv_conversations where appearance_id = ${appearanceId}`)).toEqual([]);
  });

  it("creates no session, and gives no token, for an archived client, without saying why", async () => {
    const { appearanceId, clientId } = await seed();
    await archiveClient(admin, clientId);
    const body = (await (await session({ appearanceId, language: "es" })).json()) as { token: unknown; expiresAt: unknown; status: { state: string } };
    expect(body).toMatchObject({ token: null, expiresAt: null, status: { state: "unavailable" } });
    expect(await rows(sql`select 1 from cnv_conversations where appearance_id = ${appearanceId}`)).toEqual([]);
  });

  it("rejects the 101st session of an IP in the hour with Retry-After, readable by the origin", async () => {
    const { appearanceId } = await seed();
    const ip = freshIp();
    for (let i = 0; i < 100; i++) expect((await session({ appearanceId, language: "es" }, { ip })).status).toBe(200);
    const response = await session({ appearanceId, language: "es" }, { ip });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: "rate_limited" } });
    expectCors(response);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect(await rows(sql`select 1 from cnv_conversations where appearance_id = ${appearanceId}`)).toHaveLength(100);
  });

  it("answers an origin of another appearance, an unknown appearance and a non-string id with the same 403 and no CORS", async () => {
    const { appearanceId } = await seed();
    const answers = await Promise.all([
      session({ appearanceId, language: "es" }, { origin: "https://evil.example" }),
      session({ appearanceId, language: "es" }, { origin: null }),
      session({ appearanceId: randomUUID(), language: "es" }),
      session({ appearanceId: 7, language: "es" }),
      session({ language: "es" }),
    ]);
    for (const response of answers) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual(denied);
      expectNoCors(response);
    }
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["an array", "[]"],
    ["null", "null"],
    ["a body over 16 KB", JSON.stringify({ appearanceId: "x", language: "x".repeat(20_000) })],
    ["no body", undefined],
  ])("answers 400 without CORS for %s", async (_, body) => {
    const response = await sessionPost(widgetRequest("POST", "session", { origin: ORIGIN, ip: freshIp(), ...(body === undefined ? {} : { body }) }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid" } });
    expectNoCors(response);
  });

  it("answers 400 with CORS when the origin is authorized but the language is not a string", async () => {
    const { appearanceId } = await seed();
    for (const language of [undefined, 5, null, ["es"]]) {
      const response = await session({ appearanceId, language });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid" } });
      expectCors(response);
    }
    expect(await rows(sql`select 1 from cnv_conversations where appearance_id = ${appearanceId}`)).toEqual([]);
  });

  it("rejects the 6001st request of an IP in the hour before reading its body, readable by the origin", async () => {
    const ip = freshIp();
    // The body is never valid here: what counts is that the read budget is spent before it is looked at.
    for (let i = 0; i < 6000; i++) expect((await session("{not json", { ip })).status).toBe(400);
    const response = await session({ appearanceId: randomUUID(), language: "es" }, { ip });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: "rate_limited" } });
    expectCors(response);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(3500);
  });

  it("fails closed with a 500 when the client IP cannot be told, before any session is created", async () => {
    const { appearanceId } = await seed();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await sessionPost(widgetRequest("POST", "session", { origin: ORIGIN, body: { appearanceId, language: "es" } }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
      expect(await rows(sql`select 1 from cnv_conversations where appearance_id = ${appearanceId}`)).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("POST /api/widget/persistence", () => {
  it("extends to a fixed 30 days from created_at on remember, never slides on repeat, shortens to 24 hours and comes back to the same 30 days", async () => {
    const { appearanceId } = await seed();
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const policy = await conversationPersistenceOf(appearanceId);
    expect(policy).toEqual({ days: 30 });
    expect((policy?.days ?? 0) * 24).toBeLessThanOrEqual(720);
    const token = await openToken(appearanceId);
    const createdAt = Date.parse(String((await rows<{ created_at: string }>(sql`select created_at from cnv_conversations where appearance_id = ${appearanceId}`))[0]!.created_at));

    const remember = await persistence(token, { remember: true });
    expect(remember.status).toBe(200);
    expectCors(remember);
    const remembered = (await remember.json()) as { expiresAt: string };
    expect(new Date(remembered.expiresAt).getTime()).toBe(createdAt + 720 * 3_600_000);

    const again = (await (await persistence(token, { remember: true })).json()) as { expiresAt: string };
    expect(again.expiresAt).toBe(remembered.expiresAt);

    const forget = await persistence(token, { remember: false });
    expect(forget.status).toBe(200);
    expectCors(forget);
    const forgotten = (await forget.json()) as { expiresAt: string };
    expect(new Date(forgotten.expiresAt).getTime()).toBe(createdAt + 24 * 3_600_000);

    const retick = (await (await persistence(token, { remember: true })).json()) as { expiresAt: string };
    expect(retick.expiresAt).toBe(remembered.expiresAt);
    const [row] = await rows<{ expires_at: string }>(sql`select expires_at from cnv_conversations where appearance_id = ${appearanceId}`);
    expect(Date.parse(row!.expires_at)).toBe(createdAt + 720 * 3_600_000);
  });

  it("ends the session when unticking shortens its normal 24-hour expiry into the past", async () => {
    const { appearanceId } = await seed();
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const token = await openToken(appearanceId);
    await persistence(token, { remember: true });
    await db.execute(sql`update cnv_conversations set created_at = now() - interval '25 hours' where appearance_id = ${appearanceId}`);

    const response = await persistence(token, { remember: false });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { expiresAt: string };
    expect(Date.parse(body.expiresAt)).toBeLessThan(Date.now());
    expect((await history(token)).status).toBe(401);
  });

  it("refuses to extend an appearance without the option, but still lets a visitor withdraw consent there", async () => {
    const { appearanceId } = await seed();
    const token = await openToken(appearanceId);
    const before = Date.parse(String((await rows<{ expires_at: string }>(sql`select expires_at from cnv_conversations where appearance_id = ${appearanceId}`))[0]!.expires_at));

    const extend = await persistence(token, { remember: true });
    expect(extend.status).toBe(403);
    expect(await extend.json()).toEqual({ error: { code: "forbidden" } });
    expectCors(extend);
    const [unchanged] = await rows<{ expires_at: string }>(sql`select expires_at from cnv_conversations where appearance_id = ${appearanceId}`);
    expect(Date.parse(unchanged!.expires_at)).toBe(before);

    const withdraw = await persistence(token, { remember: false });
    expect(withdraw.status).toBe(200);
    expectCors(withdraw);
    expect(new Date(((await withdraw.json()) as { expiresAt: string }).expiresAt).getTime()).toBe(before);
  });

  it("still shortens a session whose appearance disabled the option after it was extended", async () => {
    const { appearanceId } = await seed();
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const token = await openToken(appearanceId);
    const createdAt = Date.parse(String((await rows<{ created_at: string }>(sql`select created_at from cnv_conversations where appearance_id = ${appearanceId}`))[0]!.created_at));
    expect((await persistence(token, { remember: true })).status).toBe(200);
    await updateAppearance(admin, appearanceId, { conversationPersistence: false });

    expect((await persistence(token, { remember: true })).status).toBe(403);
    const withdraw = await persistence(token, { remember: false });
    expect(withdraw.status).toBe(200);
    expect(new Date(((await withdraw.json()) as { expiresAt: string }).expiresAt).getTime()).toBe(createdAt + 24 * 3_600_000);
  });

  it("answers a token of another appearance with 401 unauthorized", async () => {
    const first = await seed({ domains: ["first.example"] });
    const second = await seed({ domains: ["second.example"] });
    await updateAppearance(admin, first.appearanceId, { conversationPersistence: true });
    const token = await openToken(first.appearanceId, "https://first.example");
    const response = await persistence(token, { remember: true }, { origin: "https://second.example" });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: "unauthorized" } });
    expectCors(response, "https://second.example");
    expect(second.appearanceId).not.toBe(first.appearanceId);
  });

  it("rejects a missing or invalid token, a bad body and an unauthorized origin", async () => {
    expect((await persistence(undefined, { remember: true })).status).toBe(401);
    const { appearanceId } = await seed();
    await updateAppearance(admin, appearanceId, { conversationPersistence: true });
    const token = await openToken(appearanceId);
    for (const body of [{}, { remember: "yes" }, { remember: 1 }, [], null]) {
      const response = await persistence(token, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid" } });
    }
    const wrongOrigin = await persistence(token, { remember: true }, { origin: "https://evil.example" });
    expect(wrongOrigin.status).toBe(401);
    expect(await wrongOrigin.json()).toEqual({ error: { code: "unauthorized" } });
    expectCors(wrongOrigin, "https://evil.example");
    const missingOrigin = await persistence(token, { remember: true }, { origin: null });
    expect(missingOrigin.status).toBe(403);
    expect(await missingOrigin.json()).toEqual(denied);
    expectNoCors(missingOrigin);
  });

  it("exposes OPTIONS through the shared preflight", async () => {
    const response = persistenceOptions(widgetRequest("OPTIONS", "persistence", { origin: ORIGIN }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
  });
});

async function conversation() {
  const seeded = await seed();
  const token = await openToken(seeded.appearanceId);
  return { ...seeded, token };
}

const messageOf = async (response: Response) => ((await response.json()) as { status: { message: string } }).status.message;

describe("GET /api/widget/history", () => {
  it("resumes the conversation of the token with its status", async () => {
    const { appearanceId, token } = await conversation();
    expect(await (await history(token)).json()).toEqual({ messages: [], status: { state: "active" } });

    fake.answer = answerWith(["Hola", ", mundo"]);
    const turn = await turnPost(widgetRequest("POST", "turn", { origin: ORIGIN, ip: freshIp(), token, body: { text: "  Buenas  ", language: "es" } }));
    expect((await readBody(turn)).text).toBe("Hola, mundo");

    const response = await history(token);
    expect(response.status).toBe(200);
    expectCors(response);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { messages: { role: string; text: string; at: string; complete: boolean }[]; status: unknown };
    expect(body.messages.map(({ role, text, complete }) => [role, text, complete])).toEqual([
      ["user", "Buenas", true],
      ["assistant", "Hola, mundo", true],
    ]);
    for (const { at } of body.messages) expect(new Date(at).toISOString()).toBe(at);
    expect(Object.keys(body.messages[0] ?? {}).toSorted()).toEqual(["at", "complete", "role", "text"]);

    await setAdminStatus(admin, (await rows<{ bot_id: string }>(sql`select bot_id from app_appearances where id = ${appearanceId}`))[0]?.bot_id ?? "", "paused");
    const paused = (await (await history(token)).json()) as { messages: unknown[]; status: { state: string } };
    expect(paused.status.state).toBe("paused");
    expect(paused.messages).toHaveLength(2);
  });

  it("gives the status in the language asked for, or else in the one the conversation was opened in", async () => {
    const { appearanceId, botId, token } = await conversation();
    await setAdminStatus(admin, botId, "paused");
    const resumed = async (query: string) => messageOf(await historyGet(widgetRequest("GET", `history${query}`, { origin: ORIGIN, ip: freshIp(), token })));

    expect(await resumed("?lang=en")).toBe(defaultTexts().en.statusPaused);
    expect(await resumed("")).toBe(defaultTexts().es.statusPaused);
    expect(await messageOf(await config(appearanceId, { lang: "en" }))).toBe(defaultTexts().en.statusPaused);
  });

  it("marks an answer the provider cut short as incomplete", async () => {
    const { token } = await conversation();
    fake.answer = answerWith(["Half an ans"], undefined, "length");
    await readBody(await turnPost(widgetRequest("POST", "turn", { origin: ORIGIN, ip: freshIp(), token, body: { text: "Tell me", language: "es" } })));

    const body = (await (await history(token)).json()) as { messages: { role: string; complete: boolean }[] };
    expect(body.messages.map(({ role, complete }) => [role, complete])).toEqual([
      ["user", true],
      ["assistant", false],
    ]);
  });

  it("answers the same 401, readable by the origin, for every token that is not good for this origin", async () => {
    const mine = await conversation();
    const foreign = await seed({ domains: ["other.example"] });
    const foreignToken = await openToken(foreign.appearanceId, "https://other.example");
    const movedBot = await conversation();
    const spare = (await createBot(admin, { clientId: movedBot.clientId, name: "Spare", systemPrompt: "p", model: "openai/gpt-x" })).id;
    await db.execute(sql`update app_appearances set bot_id = ${spare} where id = ${movedBot.appearanceId}`);
    const expired = await conversation();
    await db.execute(sql`update cnv_conversations set created_at = now() - interval '2 days', expires_at = now() - interval '1 day' where appearance_id = ${expired.appearanceId}`);

    const answers = await Promise.all([
      history(undefined),
      history("not-a-token"),
      history(randomUUID().replaceAll("-", "").repeat(2).slice(0, 43)),
      history(mine.token, { origin: "https://evil.example" }),
      // The token of another appearance, used from the origin of the one it belongs to or from this one's.
      history(foreignToken, { origin: ORIGIN }),
      history(mine.token, { origin: "https://other.example" }),
      history(movedBot.token),
      history(expired.token),
    ]);
    for (const response of answers) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: "unauthorized" } });
    }
    expectCors(answers[0] as Response);
    // A 401 before the origin is authorized echoes the asking origin: its body is generic.
    expectCors(answers[3] as Response, "https://evil.example");
    expectCors(answers[5] as Response, "https://other.example");
    // The right token from the right origin still works.
    expect((await history(foreignToken, { origin: "https://other.example" })).status).toBe(200);
  });

  it("answers 403 without CORS when the request has no Origin, even with a good token", async () => {
    const { token } = await conversation();
    const response = await history(token, { origin: null });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(denied);
    expectNoCors(response);
  });

  it("rejects the 6001st read of an IP in the hour with Retry-After, readable by the origin", async () => {
    const ip = freshIp();
    for (let i = 0; i < 6000; i++) await history("not-a-token", { ip });
    const response = await history("not-a-token", { ip });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: "rate_limited" } });
    expectCors(response);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(3500);
  });
});
