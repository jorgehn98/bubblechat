import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getAgentSettings, getBot } from "@/cores/bots";
import { archiveClient, createClient } from "@/cores/clients";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { botAgentAction } from "./[id]/actions";
import { createBotAction } from "./actions";

// The actions only need who is asking, the locale and a way to leave the page: the cores are real.
const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("../_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const form = (entries: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const newClient = async () => (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
const bot = (clientId: string, over: Array<[string, string]> = []) =>
  form([["name", "Faro"], ["clientId", clientId], ["systemPrompt", "You are Faro."], ["model", "openai/gpt-5.5"], ...over]);

async function created(clientId: string, over: Array<[string, string]> = []): Promise<string> {
  const error = await createBotAction({}, bot(clientId, over)).catch((e: Error) => e);
  if (!(error instanceof Error)) throw new Error("expected a redirect");
  return error.message.replace("redirect:/bots/", "");
}

describe("createBotAction", () => {
  it("creates the bot with its agent and opens it", async () => {
    const id = await created(await newClient(), [["fallbackModels", "qwen/qwen4-35b-a3b"], ["zdr", "on"]]);
    expect(await getAgentSettings(admin, id)).toEqual({ systemPrompt: "You are Faro.", model: "openai/gpt-5.5", fallbackModels: ["qwen/qwen4-35b-a3b"], zdr: true });
  });

  it("keeps what was typed and says which field to fix", async () => {
    const state = await createBotAction({}, bot(await newClient(), [["fallbackModels", "openai/gpt-5.5"]]));
    expect(state.errors).toEqual({ fallbackModels: "A fallback cannot be the main model: remove it from the list." });
    expect(state.values).toMatchObject({ name: "Faro", fallbackModels: ["openai/gpt-5.5"] });
  });

  it("puts an archived or unknown client on the client field", async () => {
    const archived = await newClient();
    await archiveClient(admin, archived);
    expect((await createBotAction({}, bot(archived))).errors).toEqual({ clientId: "The client is archived: restore it first." });
    expect((await createBotAction({}, bot(randomUUID()))).errors?.clientId).toBe("It no longer exists or you do not have access to it.");
  });
});

describe("botAgentAction", () => {
  it("saves the agent's fields, with the switch off when it posts nothing", async () => {
    const id = await created(await newClient(), [["zdr", "on"]]);
    const state = await botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "New prompt."], ["model", "qwen/qwen4-35b-a3b"]]));
    expect(state.notice).toEqual({ tone: "success", text: "Agent saved." });
    expect(await getAgentSettings(admin, id)).toEqual({ systemPrompt: "New prompt.", model: "qwen/qwen4-35b-a3b", fallbackModels: [], zdr: false });
  });

  it("answers a refused save with the typed values and the field to fix", async () => {
    const id = await created(await newClient());
    const state = await botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "Typed"], ["model", "not a model!"]]));
    expect(state.errors).toEqual({ model: "Use an OpenRouter model id in the form provider/model." });
    expect(state.values).toMatchObject({ systemPrompt: "Typed" });
    expect((await getAgentSettings(admin, id))?.systemPrompt).toBe("You are Faro.");
  });

  it("pauses and resumes, and leaves any other intent alone", async () => {
    const id = await created(await newClient());
    await botAgentAction(id, {}, form([["intent", "pause"]]));
    expect((await getBot(admin, id))?.status).toBe("paused");
    await botAgentAction(id, {}, form([["intent", "resume"]]));
    expect((await getBot(admin, id))?.status).toBe("active");
    expect(await botAgentAction(id, {}, form([["intent", "delete"]]))).toEqual({});
  });
});
