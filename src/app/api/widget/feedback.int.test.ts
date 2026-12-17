import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { appendAssistantMessage, appendVisitorMessage, openSession } from "@/cores/conversations";
import { closeDb, runMigrations } from "@/platform/db";

import { OPTIONS as feedbackOptions, POST as feedbackPost } from "./feedback/route";
import { GET as historyGet } from "./history/route";
import { freshIp, ORIGIN, seed, widgetRequest } from "./_lib/test-kit";

const url = inject("testDatabaseUrl");

beforeAll(() => runMigrations(url));
afterAll(() => closeDb());

const EXPOSE = "Retry-After, X-BubbleChat-Message-Ref";

async function conversation() {
  const seeded = await seed();
  const session = await openSession({ clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "es" });
  await appendVisitorMessage({ conversationId: session.conversationId, text: "Hola" });
  const ref = randomBytes(24).toString("base64url");
  await appendAssistantMessage({ conversationId: session.conversationId, text: "¿En qué te ayudo?", complete: true, ref });
  return { ...seeded, token: session.token, conversationId: session.conversationId, ref };
}

const post = (token: string | undefined, body: unknown, options: { origin?: string | null; ip?: string } = {}) =>
  feedbackPost(
    widgetRequest("POST", "feedback", {
      origin: (options.origin === undefined ? ORIGIN : options.origin) ?? undefined,
      ip: options.ip ?? freshIp(),
      ...(token === undefined ? {} : { token }),
      body,
    }),
  );

const history = (token: string) => historyGet(widgetRequest("GET", "history", { origin: ORIGIN, ip: freshIp(), token }));

describe("POST /api/widget/feedback", () => {
  it("rates an assistant message by its ref, exposes the result in history, and can change or clear it", async () => {
    const c = await conversation();
    const first = await post(c.token, { ref: c.ref, value: "positive" });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ value: "positive" });
    expect(first.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(first.headers.get("access-control-expose-headers")).toBe(EXPOSE);

    const body = (await (await history(c.token)).json()) as { messages: Array<Record<string, unknown>> };
    expect(body.messages[0]).toMatchObject({ role: "user" });
    expect(body.messages[0]).not.toHaveProperty("ref");
    expect(body.messages[0]).not.toHaveProperty("feedback");
    expect(body.messages[1]).toMatchObject({ role: "assistant", ref: c.ref, feedback: "positive" });

    expect(await (await post(c.token, { ref: c.ref, value: "negative" })).json()).toEqual({ value: "negative" });
    expect(((await (await history(c.token)).json()) as { messages: Array<{ feedback?: string }> }).messages[1]?.feedback).toBe("negative");

    expect(await (await post(c.token, { ref: c.ref, value: null })).json()).toEqual({ value: null });
    const cleared = ((await (await history(c.token)).json()) as { messages: Array<{ feedback?: string }> }).messages[1];
    expect(cleared).not.toHaveProperty("feedback");
  });

  it("answers 404 for another conversation's ref and for an unknown one, without changing anything", async () => {
    const mine = await conversation();
    const other = await conversation();
    for (const ref of [other.ref, randomBytes(24).toString("base64url")]) {
      const response = await post(mine.token, { ref, value: "positive" });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: { code: "not_found" } });
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    }
  });

  it("rejects invalid bodies and refs with 400, invalid tokens with 401, and a missing origin with 403", async () => {
    const c = await conversation();
    const invalid = [
      await post(c.token, "{not json"),
      await post(c.token, "[]"),
      await post(c.token, {}),
      await post(c.token, { ref: 42, value: "positive" }),
      await post(c.token, { ref: c.ref, value: "up" }),
      await post(c.token, { ref: "not-a-ref", value: "positive" }),

    ];
    for (const response of invalid) {
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid" } });
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      expect(response.headers.get("access-control-expose-headers")).toBe(EXPOSE);
    }
    const unauthorized = [await post(undefined, { ref: c.ref, value: "positive" }), await post("not-a-token", { ref: c.ref, value: "positive" })];
    for (const response of unauthorized) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: "unauthorized" } });
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    }
    const noOrigin = await post(c.token, { ref: c.ref, value: "positive" }, { origin: null });
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.json()).toEqual({ error: { code: "origin_denied" } });
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
    expect(((await (await history(c.token)).json()) as { messages: Array<{ feedback?: string }> }).messages[1]).not.toHaveProperty("feedback");
  });

  it("answers the CORS preflight", async () => {
    const response = feedbackOptions(widgetRequest("OPTIONS", "feedback", { origin: ORIGIN }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});
