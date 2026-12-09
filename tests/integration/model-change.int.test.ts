import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { botAgentAction } from "@/app/(panel)/bots/[id]/actions";
import { POST as sessionPost } from "@/app/api/widget/session/route";
import { POST as turnPost } from "@/app/api/widget/turn/route";
import { answerWith, freshIp, ORIGIN, readBody, seed, startFakeModel, widgetRequest, type FakeModel } from "@/app/api/widget/_lib/test-kit";
import { getAgentSettings } from "@/cores/bots";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

// The panel's own command and the widget's own turn route, with only OpenRouter simulated. It lives
// outside src/ because it joins a panel action and a widget route, which no single surface owns.
const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("@/app/(panel)/_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));

let fake: FakeModel;

beforeAll(async () => {
  // Before the first getEnv() of this file, which caches what it reads.
  fake = await startFakeModel();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(inject("testDatabaseUrl"));
});

afterAll(async () => {
  await fake.close();
  await closeDb();
});

const MODEL_A = "deepseek/deepseek-v4.1-flash-1017";
const MODEL_B = "meta/muse-ember-1.1:free";

const save = (botId: string, model: string, fallbackModels: string[] = []) => {
  const data = new FormData();
  data.append("intent", "save");
  data.append("systemPrompt", "You help visitors of {{brand_name}}.");
  data.append("model", model);
  for (const fallback of fallbackModels) data.append("fallbackModels", fallback);
  return botAgentAction(botId, {}, data);
};

describe("changing a bot's model in the panel", () => {
  it("is what the very next widget turn asks OpenRouter for, in the same process", async () => {
    fake.answer = answerWith(["ok"]);
    const { botId, appearanceId } = await seed();
    const session = await sessionPost(widgetRequest("POST", "session", { origin: ORIGIN, ip: freshIp(), body: { appearanceId, language: "en" } }));
    const { token } = (await session.json()) as { token: string };
    const say = async (text: string) => {
      const before = fake.requests.length;
      const response = await turnPost(widgetRequest("POST", "turn", { origin: ORIGIN, ip: freshIp(), token, body: { text, language: "en" } }));
      expect(response.status).toBe(200);
      await readBody(response);
      expect(fake.requests).toHaveLength(before + 1);
      return fake.requests[before]!.body;
    };

    expect((await save(botId, MODEL_A, ["anthropic/claude-y"])).notice?.tone).toBe("success");
    expect(await say("First")).toMatchObject({ model: MODEL_A, models: ["anthropic/claude-y"] });

    // What an admin pastes: the id with the spaces of the copy, and no fallback any more.
    expect((await save(botId, `  ${MODEL_B}  `)).notice?.tone).toBe("success");
    expect((await getAgentSettings(admin, botId))?.model).toBe(MODEL_B);
    const next = await say("Second");
    expect(next.model).toBe(MODEL_B);
    expect(next.models).toBeUndefined();

    // And back, so a turn keeps following the saved value rather than the first change.
    await save(botId, MODEL_A);
    expect((await say("Third")).model).toBe(MODEL_A);
  });
});
