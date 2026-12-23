import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getAgentSettings, getBot } from "@/cores/bots";
import { archiveClient, createClient } from "@/cores/clients";
import { botSpendCap } from "@/cores/models";
import { closeDb, getDb, runMigrations } from "@/platform/db";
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
const unset = {
  reasoningEffort: null,
  maxOutputTokens: null,
  turnTimeoutSeconds: null,
  toolTimeoutSeconds: null,
  maxSteps: null,
  maxToolCalls: null,
  historyMessages: null,
  mcpConcurrentCalls: null,
  provider: null,
  providerOnly: false,
  imageHosts: [],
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
    expect(await getAgentSettings(admin, id)).toEqual({ systemPrompt: "You are Faro.", model: "openai/gpt-5.5", fallbackModels: ["qwen/qwen4-35b-a3b"], zdr: true, ...unset });
  });

  it("takes a pasted id as it is once trimmed, and the fallback inputs left empty as no model", async () => {
    const id = await created(await newClient(), [["fallbackModels", ""], ["fallbackModels", "  qwen/qwen4-35b-a3b "], ["fallbackModels", "  "]]);
    expect(await getAgentSettings(admin, id)).toMatchObject({ model: "openai/gpt-5.5", fallbackModels: ["qwen/qwen4-35b-a3b"] });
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
    expect(await getAgentSettings(admin, id)).toEqual({ systemPrompt: "New prompt.", model: "qwen/qwen4-35b-a3b", fallbackModels: [], zdr: false, ...unset });
  });

  it("saves the provider and how to use it, and puts an id that is not a provider slug on its field (BOT-D13)", async () => {
    const id = await created(await newClient());
    const save = (over: Array<[string, string]>) => botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "Prompt"], ["model", "openai/gpt-5.5"], ...over]));
    await save([["provider", "DeepInfra/FP4"], ["providerMode", "only"]]);
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: "deepinfra/fp4", providerOnly: true });
    const refused = await save([["provider", "deep infra"], ["providerMode", "prefer"]]);
    expect(Object.keys(refused.errors ?? {})).toEqual(["provider"]);
    expect(refused.values).toMatchObject({ provider: "deep infra", providerMode: "prefer" });
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: "deepinfra/fp4", providerOnly: true });
    await save([["provider", ""], ["providerMode", "only"]]);
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: null, providerOnly: false });
  });

  it("saves the optional settings as typed, and an empty field turns its setting off", async () => {
    const id = await created(await newClient());
    const save = (over: Array<[string, string]>) => botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "Prompt"], ["model", "openai/gpt-5.5"], ...over]));
    const state = await save([
      ["reasoningEffort", "max"], ["maxOutputTokens", " 4096 "], ["turnTimeoutSeconds", "300"], ["toolTimeoutSeconds", "20"], ["maxSteps", "8"], ["maxToolCalls", "12"], ["historyMessages", "30"], ["mcpConcurrentCalls", "25"],
    ]);
    expect(state.notice?.tone).toBe("success");
    expect(await getAgentSettings(admin, id)).toMatchObject({ reasoningEffort: "max", maxOutputTokens: 4096, turnTimeoutSeconds: 300, toolTimeoutSeconds: 20, maxSteps: 8, maxToolCalls: 12, historyMessages: 30, mcpConcurrentCalls: 25 });

    // The Model default option and the cleared fields post empty text: everything is off again.
    await save([["reasoningEffort", ""], ["maxOutputTokens", ""], ["turnTimeoutSeconds", "  "], ["toolTimeoutSeconds", ""], ["maxSteps", ""], ["maxToolCalls", ""], ["historyMessages", ""], ["mcpConcurrentCalls", ""]]);
    expect(await getAgentSettings(admin, id)).toMatchObject(unset);
  });

  it("says which optional setting to fix, and keeps what was typed and what was saved", async () => {
    const id = await created(await newClient());
    const state = await botAgentAction(
      id,
      {},
      form([["intent", "save"], ["systemPrompt", "Prompt"], ["model", "openai/gpt-5.5"], ["reasoningEffort", "extreme"], ["maxOutputTokens", "50"], ["turnTimeoutSeconds", "soon"], ["maxSteps", "101"], ["maxToolCalls", "1.5"], ["historyMessages", "1e3"], ["mcpConcurrentCalls", "0"]]),
    );
    expect(state.errors).toEqual({
      reasoningEffort: "Pick one of the levels in the list.",
      maxOutputTokens: "At least 100 tokens.",
      turnTimeoutSeconds: "Enter a whole number of seconds between 5 and 3,600, or leave it empty.",
      maxSteps: "At most 100.",
      maxToolCalls: "Enter a whole number between 1 and 100, or leave it empty.",
      historyMessages: "Enter a whole number of messages between 1 and 1,000, or leave it empty.",
      mcpConcurrentCalls: "At least 1.",
    });
    expect(state.values).toMatchObject({ reasoningEffort: "extreme", maxOutputTokens: "50", turnTimeoutSeconds: "soon" });
    expect(await getAgentSettings(admin, id)).toMatchObject(unset);
  });

  it("saves a model pasted with spaces around it and drops the fallback inputs left empty", async () => {
    const id = await created(await newClient(), [["fallbackModels", "qwen/qwen4-35b-a3b"]]);
    const state = await botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "Prompt"], ["model", " meta/muse-ember-1.1:free\n"], ["fallbackModels", ""], ["fallbackModels", ""]]));
    expect(state.notice?.tone).toBe("success");
    expect(await getAgentSettings(admin, id)).toMatchObject({ model: "meta/muse-ember-1.1:free", fallbackModels: [] });
  });

  it("answers a refused save with the typed values and the field to fix", async () => {
    const id = await created(await newClient());
    const state = await botAgentAction(id, {}, form([["intent", "save"], ["systemPrompt", "Typed"], ["model", "not a model!"]]));
    expect(state.errors).toEqual({ model: "Use an OpenRouter model id in the form provider/model." });
    expect(state.values).toMatchObject({ systemPrompt: "Typed" });
    expect((await getAgentSettings(admin, id))?.systemPrompt).toBe("You are Faro.");
  });

  it("keeps what a refused save had typed when the bot is paused or resumed next, until it is saved", async () => {
    const id = await created(await newClient());
    const typed: Array<[string, string]> = [["intent", "save"], ["systemPrompt", "Typed"]];
    const refused = await botAgentAction(id, {}, form([...typed, ["model", "not a model!"]]));
    const paused = await botAgentAction(id, refused, form([["intent", "pause"]]));
    expect(paused).toEqual({ intent: "pause", notice: { tone: "success", text: "Bot paused: the widget shows the paused message." }, values: refused.values });
    const resumed = await botAgentAction(id, paused, form([["intent", "resume"]]));
    expect(resumed.values).toMatchObject({ systemPrompt: "Typed", model: "not a model!" });
    const unknown = await botAgentAction(randomUUID(), resumed, form([["intent", "pause"]]));
    expect(unknown).toMatchObject({ notice: { tone: "danger" }, values: { systemPrompt: "Typed" } });
    expect((await botAgentAction(id, resumed, form([...typed, ["model", "openai/gpt-5.5"]]))).values).toBeUndefined();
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

const monthly = async (id: string) => (await botSpendCap(admin, id)).monthlyUsd;

describe("botAgentAction · spend cap", () => {
  it("saves the amount typed with a comma as a decimal and says so", async () => {
    const id = await created(await newClient());
    const state = await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", " 12,5 "]]));
    expect(state).toEqual({ intent: "cap-save", spend: { notice: { tone: "success", text: "Cap saved." } } });
    expect(await monthly(id)).toBe("12.5000");
    await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", "30"]]));
    expect(await monthly(id)).toBe("30.0000");
  });

  it("keeps what was typed and says what to fix when the amount is not one, leaving the cap as it was", async () => {
    const id = await created(await newClient());
    await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", "10"]]));
    for (const typed of ["abc", "", "0", "-5", "1,2,3", "1.23456", "100000000"]) {
      const state = await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", typed]]));
      expect(state.spend?.value).toBe(typed);
      expect(state.spend?.error).toMatch(/^Write an amount above zero/);
      expect(state.spend?.notice).toBeUndefined();
    }
    expect(await monthly(id)).toBe("10.0000");
  });

  it("refuses an amount that reads as a thousands separator, keeping what was typed and the cap as it was", async () => {
    const id = await created(await newClient());
    await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", "10"]]));
    for (const typed of ["1,000", "1.000", " 2,500 ", "100.000"]) {
      const state = await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", typed]]));
      expect(state.spend?.value).toBe(typed);
      expect(state.spend?.error).toMatch(/^Write the amount without a thousands separator/);
      expect(state.spend?.notice).toBeUndefined();
    }
    expect(await monthly(id)).toBe("10.0000");
    for (const [typed, stored] of [["0,500", "0.5000"], ["12.3450", "12.3450"], ["1000", "1000.0000"]] as const) {
      await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", typed]]));
      expect(await monthly(id)).toBe(stored);
    }
  });

  it("takes the client of the cap from the bot and ignores a clientId in the form", async () => {
    const clientId = await newClient();
    const id = await created(clientId);
    const other = await newClient();
    await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", "10"], ["clientId", other]]));
    const rows = [...(await getDb().execute<{ client_id: string }>(sql`select client_id from mdl_bot_caps where bot_id = ${id}`))];
    expect(rows).toEqual([{ client_id: (await getBot(admin, id))?.clientId }]);
    expect(rows[0]?.client_id).toBe(clientId);
  });

  it("removes the cap without reading the field, and does not mind a bot that has none", async () => {
    const id = await created(await newClient());
    await botAgentAction(id, {}, form([["intent", "cap-save"], ["monthlyUsd", "10"]]));
    const removed = await botAgentAction(id, {}, form([["intent", "cap-remove"], ["monthlyUsd", "not read"]]));
    expect(removed.spend?.notice).toEqual({ tone: "success", text: "Cap removed: the bot has no spend limit." });
    expect(await monthly(id)).toBeNull();
    expect((await botAgentAction(id, {}, form([["intent", "cap-remove"]]))).spend?.notice?.tone).toBe("success");
  });

  it("answers an unknown bot as not found and sets nothing", async () => {
    const state = await botAgentAction(randomUUID(), {}, form([["intent", "cap-save"], ["monthlyUsd", "10"]]));
    expect(state.spend?.notice).toEqual({ tone: "danger", text: "Not found." });
  });
});
