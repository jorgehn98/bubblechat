import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { archiveClient, createClient } from "@/cores/clients";
import { REASONING_EFFORTS } from "@/cores/models";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, InvalidCursorError, runMigrations, safeErrorCode } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  agentConfig,
  agentModels,
  botFeedbackEnabled,
  botImageHosts,
  botLanguages,
  botName,
  botStatus,
  botsOfClients,
  createBot,
  getAgentSettings,
  getBot,
  getFeedbackSetting,
  listBots,
  ownerOf,
  setAdminStatus,
  setBotFeedbackEnabled,
  setBotLanguages,
  updateAgentConfig,
  type ListBotsInput,
} from ".";
import { botBots } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);

const newClient = async () => (await createClient(admin, { name: `Client ${tag()}` })).id;
const agent = { systemPrompt: "You help visitors of {{brand_name}}.", model: "openai/gpt-5.5", fallbackModels: ["x-ai/grok-4.7"], zdr: false };
/** What a bot has until the admin sets them: nothing is sent to the model and nothing is applied (BOT-D12). */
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
const newBot = async (clientId: string, name = `Bot ${tag()}`, extra: Partial<typeof agent> = {}) =>
  (await createBot(admin, { clientId, name, ...agent, ...extra })).id;

const auditOf = async (id: string) => (await auditFor({ type: "bot", id }, { limit: 20 })).items.toReversed();
const actionsOf = async (id: string) => (await auditOf(id)).map((entry) => entry.change.action);
const fieldsOf = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as InvalidInputError).fields;

async function names(scope: Scope, input: Omit<ListBotsInput, "cursor">) {
  const found: string[] = [];
  let cursor: string | undefined;
  let total = -1;
  do {
    const page = await listBots(scope, { ...input, cursor });
    found.push(...page.items.map((bot) => bot.name));
    total = page.total;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return { names: found, total };
}

describe("bots: commands", () => {
  it("creates a bot with its agent and records who did it, with field names only", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId, "  Support  ");
    expect(await getBot(admin, id)).toMatchObject({ id, clientId, name: "Support", status: "active" });
    expect(await getAgentSettings(admin, id)).toEqual({ ...agent, ...unset });
    expect(await ownerOf(id)).toEqual({ clientId });
    expect(await botName(id)).toBe("Support");
    const [entry] = await auditOf(id);
    expect(entry).toMatchObject({
      actor: { type: "admin", id: admin.userId },
      subject: { type: "bot", id, clientId },
      change: { action: "bot.create", fields: ["name", "systemPrompt", "model", "fallbackModels", "zdr"] },
    });
  });

  it("rejects invalid agent fields with their codes", async () => {
    const clientId = await newClient();
    const create = (change: object) => createBot(admin, { clientId, name: "Bot", ...agent, ...change });
    expect(await fieldsOf(create({ name: "  " }))).toEqual({ name: "required" });
    expect(await fieldsOf(create({ systemPrompt: "" }))).toEqual({ systemPrompt: "required" });
    expect(await fieldsOf(create({ model: "not a model" }))).toEqual({ model: "invalid" });
    expect(await fieldsOf(create({ fallbackModels: ["a/b", "c/d", "e/f", "g/h"] }))).toEqual({ fallbackModels: "too_many" });
    expect(await fieldsOf(create({ fallbackModels: ["a/b", "a/b"] }))).toEqual({ fallbackModels: "duplicate" });
    expect(await fieldsOf(create({ fallbackModels: [agent.model] }))).toEqual({ fallbackModels: "same_as_model" });
    expect((await listBots(admin, { clientId, limit: 10 })).total).toBe(0);
  });

  it("refuses a client that is archived, unknown or malformed", async () => {
    const archived = await newClient();
    await archiveClient(admin, archived);
    const create = (clientId: string) => createBot(admin, { clientId, name: "Bot", ...agent });
    await expect(create(archived)).rejects.toThrow(new ConflictError("client_archived"));
    await expect(create(randomUUID())).rejects.toThrow(NotFoundError);
    await expect(create("not-a-uuid")).rejects.toThrow(NotFoundError);
  });

  it("changes only the given agent fields and records exactly those", async () => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, { model: "anthropic/claude-sonnet-5.5", zdr: true });
    expect(await getAgentSettings(admin, id)).toEqual({ ...agent, ...unset, model: "anthropic/claude-sonnet-5.5", zdr: true });
    await updateAgentConfig(admin, id, { fallbackModels: [], systemPrompt: "New" });
    expect(await getAgentSettings(admin, id)).toEqual({
      systemPrompt: "New",
      model: "anthropic/claude-sonnet-5.5",
      fallbackModels: [],
      zdr: true,
      ...unset,
    });
    const entries = (await auditOf(id)).slice(1);
    expect(entries.map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["bot.update_agent", ["model", "zdr"]],
      ["bot.update_agent", ["systemPrompt", "fallbackModels"]],
    ]);
  });

  it("sets the optional settings, keeps them when absent, clears them with null, and records each by field name", async () => {
    const id = await newBot(await newClient());
    const set = { reasoningEffort: "xhigh", maxOutputTokens: 4096, turnTimeoutSeconds: 300, toolTimeoutSeconds: 20, maxSteps: 8, maxToolCalls: 12, historyMessages: 40, mcpConcurrentCalls: 25 } as const;
    await updateAgentConfig(admin, id, set);
    expect(await getAgentSettings(admin, id)).toEqual({ ...agent, ...unset, ...set });
    expect(await agentConfig(id)).toMatchObject(set);

    // Absent keeps the value, and the same values again change nothing.
    await updateAgentConfig(admin, id, { zdr: true });
    await updateAgentConfig(admin, id, set);
    expect(await getAgentSettings(admin, id)).toMatchObject({ zdr: true, ...set });

    await updateAgentConfig(admin, id, { reasoningEffort: null, maxSteps: null });
    expect(await getAgentSettings(admin, id)).toMatchObject({ ...set, reasoningEffort: null, maxSteps: null });
    await updateAgentConfig(admin, id, { maxOutputTokens: null, turnTimeoutSeconds: null, toolTimeoutSeconds: null, maxToolCalls: null, historyMessages: null, mcpConcurrentCalls: null });
    expect(await getAgentSettings(admin, id)).toEqual({ ...agent, ...unset, zdr: true });

    expect((await auditOf(id)).slice(1).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["bot.update_agent", ["reasoningEffort", "maxOutputTokens", "turnTimeoutSeconds", "toolTimeoutSeconds", "maxSteps", "maxToolCalls", "historyMessages", "mcpConcurrentCalls"]],
      ["bot.update_agent", ["zdr"]],
      ["bot.update_agent", ["reasoningEffort", "maxSteps"]],
      ["bot.update_agent", ["maxOutputTokens", "turnTimeoutSeconds", "toolTimeoutSeconds", "maxToolCalls", "historyMessages", "mcpConcurrentCalls"]],
    ]);
  });

  it("takes every reasoning effort OpenRouter documents, exactly as given, and refuses anything else", async () => {
    const id = await newBot(await newClient());
    for (const reasoningEffort of REASONING_EFFORTS) {
      await updateAgentConfig(admin, id, { reasoningEffort });
      expect((await getAgentSettings(admin, id))?.reasoningEffort).toBe(reasoningEffort);
    }
    for (const reasoningEffort of ["extreme", "High", "", 3]) {
      expect(await fieldsOf(updateAgentConfig(admin, id, { reasoningEffort: reasoningEffort as never }))).toEqual({ reasoningEffort: "invalid" });
    }
    expect((await getAgentSettings(admin, id))?.reasoningEffort).toBe("none");
  });

  it("pins an OpenRouter provider by its slug, in lowercase, preferred or alone, and clearing it clears «only» (BOT-D13)", async () => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, { provider: " DeepInfra/FP4 ", providerOnly: true });
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: "deepinfra/fp4", providerOnly: true });
    expect(await agentConfig(id)).toMatchObject({ provider: "deepinfra/fp4", providerOnly: true });
    await updateAgentConfig(admin, id, { providerOnly: false });
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: "deepinfra/fp4", providerOnly: false });
    for (const provider of ["deep infra", "a/b/c", "-x", "https://example.com", ""]) {
      expect(await fieldsOf(updateAgentConfig(admin, id, { provider }))).toEqual({ provider: "invalid" });
    }
    await updateAgentConfig(admin, id, { provider: "relace", providerOnly: true });
    await updateAgentConfig(admin, id, { provider: null });
    expect(await getAgentSettings(admin, id)).toMatchObject({ provider: null, providerOnly: false });
    expect((await auditOf(id)).map((entry) => entry.change.fields).slice(-4)).toEqual([
      ["provider", "providerOnly"],
      ["providerOnly"],
      ["provider", "providerOnly"],
      ["provider", "providerOnly"],
    ]);
  });

  it("keeps the picture hosts normalized and without repeats, gives them by id, and refuses what is not a host (BOT-D15)", async () => {
    const id = await newBot(await newClient());
    expect(await botImageHosts(id)).toEqual([]);
    await updateAgentConfig(admin, id, { imageHosts: [" IMG.Example.com ", "img.example.com", "cdn.example.org"] });
    expect(await getAgentSettings(admin, id)).toMatchObject({ imageHosts: ["img.example.com", "cdn.example.org"] });
    expect(await botImageHosts(id)).toEqual(["img.example.com", "cdn.example.org"]);
    await updateAgentConfig(admin, id, { zdr: true });
    expect(await botImageHosts(id)).toEqual(["img.example.com", "cdn.example.org"]);
    for (const host of ["https://img.example.com", "img.example.com/a", "img.example.com:8443", "*.example.com", "10.0.0.5", ""]) {
      expect(await fieldsOf(updateAgentConfig(admin, id, { imageHosts: ["ok.example.com", host] }))).toEqual({ "imageHosts.1": "invalid" });
    }
    const many = Array.from({ length: 33 }, (_, i) => `h${i}.example.com`);
    expect(await fieldsOf(updateAgentConfig(admin, id, { imageHosts: many }))).toEqual({ imageHosts: "too_many" });
    await updateAgentConfig(admin, id, { imageHosts: many.slice(1) });
    await updateAgentConfig(admin, id, { imageHosts: [] });
    expect(await botImageHosts(id)).toEqual([]);
    expect((await auditOf(id)).at(-1)?.change.fields).toEqual(["imageHosts"]);
    for (const unknown of [randomUUID(), "not-a-uuid"]) expect(await botImageHosts(unknown)).toBeNull();
  });

  it.each([
    ["maxOutputTokens", 100, 200_000],
    ["turnTimeoutSeconds", 5, 3600],
    ["toolTimeoutSeconds", 1, 600],
    ["maxSteps", 2, 100],
    ["maxToolCalls", 1, 100],
    ["historyMessages", 1, 1000],
    ["mcpConcurrentCalls", 1, 100],
  ] as const)("keeps %s between %i and %i, as a whole number", async (field, min, max) => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, { [field]: min });
    await updateAgentConfig(admin, id, { [field]: max });
    expect((await getAgentSettings(admin, id))?.[field]).toBe(max);
    expect(await fieldsOf(updateAgentConfig(admin, id, { [field]: min - 1 }))).toEqual({ [field]: "too_small" });
    expect(await fieldsOf(updateAgentConfig(admin, id, { [field]: max + 1 }))).toEqual({ [field]: "too_large" });
    for (const typed of [1.5, Number.NaN, "7", true]) expect(await fieldsOf(updateAgentConfig(admin, id, { [field]: typed as never }))).toEqual({ [field]: "invalid" });
    expect((await getAgentSettings(admin, id))?.[field]).toBe(max);
  });

  it("records nothing when an update changes nothing", async () => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, {});
    await updateAgentConfig(admin, id, { ...agent });
    await updateAgentConfig(admin, id, { systemPrompt: `  ${agent.systemPrompt} `, zdr: false });
    expect(await actionsOf(id)).toEqual(["bot.create"]);
  });

  it("checks the fallbacks against the model it ends up with", async () => {
    const id = await newBot(await newClient());
    // The new model is a stored fallback: invalid together, though each is valid alone.
    expect(await fieldsOf(updateAgentConfig(admin, id, { model: "x-ai/grok-4.7" }))).toEqual({ fallbackModels: "same_as_model" });
    expect(await fieldsOf(updateAgentConfig(admin, id, { fallbackModels: ["a/b", "a/b"] }))).toEqual({ fallbackModels: "duplicate" });
    // Both at once is fine.
    await updateAgentConfig(admin, id, { model: "x-ai/grok-4.7", fallbackModels: [agent.model] });
    expect(await getAgentSettings(admin, id)).toMatchObject({ model: "x-ai/grok-4.7", fallbackModels: [agent.model] });
  });

  it("pauses and resumes, and setting the status it already has records nothing", async () => {
    const id = await newBot(await newClient());
    await setAdminStatus(admin, id, "active");
    await setAdminStatus(admin, id, "paused");
    await setAdminStatus(admin, id, "paused");
    expect((await getBot(admin, id))?.status).toBe("paused");
    await setAdminStatus(admin, id, "active");
    expect((await getBot(admin, id))?.status).toBe("active");
    expect(await actionsOf(id)).toEqual(["bot.create", "bot.pause", "bot.resume"]);
    await expect(setAdminStatus(admin, id, "archived" as never)).rejects.toThrow(InvalidInputError);
  });

  it("answers a malformed or unknown id as not found", async () => {
    for (const id of ["not-a-uuid", randomUUID()]) {
      await expect(updateAgentConfig(admin, id, { zdr: true })).rejects.toThrow(NotFoundError);
      await expect(setAdminStatus(admin, id, "paused")).rejects.toThrow(NotFoundError);
      expect(await getBot(admin, id)).toBeNull();
      expect(await getAgentSettings(admin, id)).toBeNull();
      expect(await ownerOf(id)).toBeNull();
      expect(await botName(id)).toBeNull();
    }
  });

  it("keeps the database rules even when written around the core", async () => {
    const clientId = await newClient();
    const row = { clientId, name: "Raw", systemPrompt: "p", model: "a/b" };
    const codeOf = async (values: Partial<typeof botBots.$inferInsert>) =>
      safeErrorCode(await getDb().insert(botBots).values({ ...row, ...values }).then(() => null, (e: unknown) => e));
    // 23514 check_violation, 23503 foreign_key_violation.
    expect(await codeOf({ fallbackModels: ["c/d", "e/f", "g/h", "i/j"] })).toBe("23514");
    expect(await codeOf({ fallbackModels: ["a/b"] })).toBe("23514");
    expect(await codeOf({ clientId: randomUUID() })).toBe("23503");
    expect(await codeOf({ reasoningEffort: "extreme" as never })).toBe("23514");
    expect(await codeOf({ maxOutputTokens: 99 })).toBe("23514");
    expect(await codeOf({ turnTimeoutSeconds: 4 })).toBe("23514");
    expect(await codeOf({ toolTimeoutSeconds: 0 })).toBe("23514");
    expect(await codeOf({ maxSteps: 1 })).toBe("23514");
    expect(await codeOf({ maxToolCalls: 101 })).toBe("23514");
    expect(await codeOf({ historyMessages: 0 })).toBe("23514");
    expect(await codeOf({ mcpConcurrentCalls: 101 })).toBe("23514");
    expect(await codeOf({ systemPrompt: "x".repeat(200_001) })).toBe("23514");
    expect(await codeOf({ imageHosts: Array.from({ length: 33 }, (_, i) => `h${i}.example.com`) })).toBe("23514");
    // «Only» needs a provider to be the only one.
    expect(await codeOf({ providerOnly: true })).toBe("23514");
    // The visitor languages (BOT-D14): at least one, from the catalogue, none twice, the default among them.
    expect(await codeOf({ languages: [] })).toBe("23514");
    expect(await codeOf({ languages: ["es", "ja" as never] })).toBe("23514");
    expect(await codeOf({ languages: ["es", "en", "es"] })).toBe("23514");
    expect(await codeOf({ languages: ["en"], defaultLanguage: "es" })).toBe("23514");
    expect(await codeOf({ languages: ["es", null as never] })).toBe("23514");
    expect(await codeOf({ languages: ["fr", "de"], defaultLanguage: "de" })).not.toBe("23514");
    // The effort levels the database takes are the ones `models` sends.
    for (const reasoningEffort of REASONING_EFFORTS) expect(await codeOf({ reasoningEffort })).not.toBe("23514");
  });
});

describe("bots: a client user", () => {
  it("cannot run any command or read the agent", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    const client = asClient(clientId);
    await expect(createBot(client, { clientId, name: "Mine", ...agent })).rejects.toThrow(ForbiddenError);
    await expect(updateAgentConfig(client, id, { zdr: true })).rejects.toThrow(ForbiddenError);
    await expect(setAdminStatus(client, id, "paused")).rejects.toThrow(ForbiddenError);
    await expect(getAgentSettings(client, id)).rejects.toThrow(ForbiddenError);
    expect(await getAgentSettings(admin, id)).toEqual({ ...agent, ...unset });
    expect((await getBot(admin, id))?.status).toBe("active");
  });

  it("sees only its own bots, and no read model carries the agent", async () => {
    const [own, other] = [await newClient(), await newClient()];
    const ownBot = await newBot(own, "Own bot");
    const otherBot = await newBot(other, "Other bot");
    const client = asClient(own);

    const bot = await getBot(client, ownBot);
    expect(Object.keys(bot ?? {}).toSorted()).toEqual(["clientId", "createdAt", "defaultLanguage", "id", "languages", "name", "status"]);
    expect(await getBot(client, otherBot)).toBeNull();
    expect(await getBot(client, randomUUID())).toBeNull();

    const page = await listBots(client, { limit: 10 });
    expect(page.items.map((b) => b.id)).toEqual([ownBot]);
    expect(Object.keys(page.items[0] ?? {}).toSorted()).toEqual(["clientId", "createdAt", "id", "name", "status"]);
  });

  it("gets an empty page for another client's id, like a client without bots", async () => {
    const [own, other, empty] = [await newClient(), await newClient(), await newClient()];
    await newBot(other);
    const client = asClient(own);
    const foreign = await listBots(client, { clientId: other, limit: 10 });
    const none = await listBots(asClient(empty), { clientId: empty, limit: 10 });
    expect(foreign).toEqual({ items: [], nextCursor: null, total: 0 });
    expect(none).toEqual(foreign);
    expect(await listBots(client, { clientId: "not-a-uuid", limit: 10 })).toEqual(foreign);
  });

  it("cannot replay another client's cursor", async () => {
    const [a, b] = [await newClient(), await newClient()];
    for (const clientId of [a, a, b, b]) await newBot(clientId);
    const first = await listBots(asClient(a), { limit: 1 });
    expect(first.nextCursor).not.toBeNull();
    await expect(listBots(asClient(b), { limit: 1, cursor: first.nextCursor ?? undefined })).rejects.toThrow(InvalidCursorError);
  });
});

describe("bots: listing", () => {
  it("lists newest first with a literal search, the status and the client as filters", async () => {
    const run = tag();
    const [a, b] = [await newClient(), await newClient()];
    const found = [`${run} a%b`, `${run} a_b`, `${run} axb`, `${run} plain`];
    const ids = [await newBot(a, found[0]), await newBot(a, found[1]), await newBot(b, found[2]), await newBot(b, found[3])];
    await setAdminStatus(admin, ids[3] as string, "paused");

    expect(await names(admin, { search: run, limit: 1 })).toEqual({ names: found.toReversed(), total: 4 });
    expect(await names(admin, { search: `${run} a%`, limit: 2 })).toEqual({ names: [found[0]], total: 1 });
    expect(await names(admin, { search: `${run} a_`, limit: 2 })).toEqual({ names: [found[1]], total: 1 });
    expect(await names(admin, { search: run, clientId: b, limit: 5 })).toEqual({ names: [found[3], found[2]], total: 2 });
    expect(await names(admin, { search: run, status: "paused", limit: 5 })).toEqual({ names: [found[3]], total: 1 });
    expect(await names(admin, { search: run, status: "active", limit: 2 })).toEqual({ names: [found[2], found[1], found[0]], total: 3 });
  });

  it("rejects a well-formed cursor whose id is not a uuid instead of failing in Postgres", async () => {
    const { encodeCursor } = await import("@/platform/db/cursor");
    const cursor = encodeCursor({ at: "2026-12-08T10:15:30.123456Z", id: "abc" });
    await expect(listBots(admin, { cursor, limit: 10 })).rejects.toThrow(InvalidCursorError);
  });
});

describe("bots: reads by id for higher cores", () => {
  it("agentConfig gives the owner, the status and the agent's settings, and follows a pause", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    expect(await agentConfig(id)).toEqual({ clientId, status: "active", ...agent, ...unset });
    await setAdminStatus(admin, id, "paused");
    expect(await agentConfig(id)).toEqual({ clientId, status: "paused", ...agent, ...unset });
  });

  it("botStatus gives only the owner and the status", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    expect(await botStatus(id)).toEqual({ clientId, status: "active" });
    await setAdminStatus(admin, id, "paused");
    expect(await botStatus(id)).toEqual({ clientId, status: "paused" });
  });

  it.each([["unknown", randomUUID()], ["malformed", "not-a-uuid"], ["empty", ""]])("answers null for a %s id", async (_, id) => {
    expect(await agentConfig(id)).toBeNull();
    expect(await botStatus(id)).toBeNull();
  });
});

describe("bots: visitor languages (BOT-D14)", () => {
  it("starts every bot with Spanish and English, Spanish the default, which is what bots had before", async () => {
    const id = await newBot(await newClient());
    expect(await botLanguages(id)).toEqual({ languages: ["es", "en"], defaultLanguage: "es" });
    expect(await getBot(admin, id)).toMatchObject({ languages: ["es", "en"], defaultLanguage: "es" });
  });

  it("stores them in the catalogue's order and reads them with the default first, and records the fields that changed", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    await setBotLanguages(admin, id, { languages: ["fr", "en", "es"], defaultLanguage: "fr" });
    const [row] = await getDb().select({ languages: botBots.languages }).from(botBots).where(eq(botBots.id, id));
    expect(row?.languages).toEqual(["es", "en", "fr"]);
    expect(await botLanguages(id)).toEqual({ languages: ["fr", "es", "en"], defaultLanguage: "fr" });
    expect(await getBot(asClient(clientId), id)).toMatchObject({ languages: ["fr", "es", "en"], defaultLanguage: "fr" });

    // The same choice in another order changes nothing.
    await setBotLanguages(admin, id, { languages: ["es", "fr", "en"], defaultLanguage: "fr" });
    await setBotLanguages(admin, id, { languages: ["es", "fr", "en"], defaultLanguage: "es" });
    await setBotLanguages(admin, id, { languages: ["de"], defaultLanguage: "de" });
    expect(await botLanguages(id)).toEqual({ languages: ["de"], defaultLanguage: "de" });
    expect((await auditOf(id)).slice(1).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["bot.update_languages", ["languages", "defaultLanguage"]],
      ["bot.update_languages", ["defaultLanguage"]],
      ["bot.update_languages", ["languages", "defaultLanguage"]],
    ]);
  });

  it("refuses an invalid choice with the field's code and changes nothing", async () => {
    const id = await newBot(await newClient());
    expect(await fieldsOf(setBotLanguages(admin, id, { languages: [], defaultLanguage: "es" }))).toEqual({ languages: "required" });
    expect(await fieldsOf(setBotLanguages(admin, id, { languages: ["es", "ja"], defaultLanguage: "es" }))).toEqual({ languages: "invalid" });
    expect(await fieldsOf(setBotLanguages(admin, id, { languages: ["es", "es"], defaultLanguage: "es" }))).toEqual({ languages: "duplicate" });
    expect(await fieldsOf(setBotLanguages(admin, id, { languages: ["es", "en"], defaultLanguage: "fr" }))).toEqual({ defaultLanguage: "not_active" });
    expect(await botLanguages(id)).toEqual({ languages: ["es", "en"], defaultLanguage: "es" });
    expect(await actionsOf(id)).toEqual(["bot.create"]);
  });

  it("is for the admin only: a client user is refused before anything is read, even for its own bot", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    const client = asClient(clientId);
    await expect(setBotLanguages(client, id, { languages: ["fr"], defaultLanguage: "fr" })).rejects.toThrow(ForbiddenError);
    await expect(setBotLanguages(client, randomUUID(), { languages: ["fr"], defaultLanguage: "fr" })).rejects.toThrow(ForbiddenError);
    await expect(setBotLanguages(client, id, { languages: [], defaultLanguage: "x" })).rejects.toThrow(ForbiddenError);
    expect(await botLanguages(id)).toEqual({ languages: ["es", "en"], defaultLanguage: "es" });
  });

  it.each([["unknown", randomUUID()], ["malformed", "not-a-uuid"], ["empty", ""]])("answers a %s id as not found, and botLanguages as null", async (_, id) => {
    await expect(setBotLanguages(admin, id, { languages: ["es"], defaultLanguage: "es" })).rejects.toThrow(NotFoundError);
    expect(await botLanguages(id)).toBeNull();
  });
});

describe("bots: answer feedback setting", () => {
  it("starts off for every bot and can be toggled by the admin, audited by field name and idempotent", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    expect(await botFeedbackEnabled(id)).toBe(false);
    expect(await getFeedbackSetting(admin, id)).toEqual({ enabled: false });

    await setBotFeedbackEnabled(admin, id, true);
    expect(await botFeedbackEnabled(id)).toBe(true);
    expect(await getFeedbackSetting(admin, id)).toEqual({ enabled: true });
    await setBotFeedbackEnabled(admin, id, true);
    expect((await auditOf(id)).slice(1).map((entry) => [entry.change.action, entry.change.fields])).toEqual([
      ["bot.update_feedback", ["feedbackEnabled"]],
    ]);

    await setBotFeedbackEnabled(admin, id, false);
    expect(await botFeedbackEnabled(id)).toBe(false);
    expect((await auditOf(id)).slice(1).map((entry) => entry.change.action)).toEqual(["bot.update_feedback", "bot.update_feedback"]);
  });

  it("refuses a non-boolean, a client asker, a malformed or unknown id, and reads null for them", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    const client = asClient(clientId);
    expect(await fieldsOf(setBotFeedbackEnabled(admin, id, "true" as never))).toEqual({ input: "invalid" });
    await expect(getFeedbackSetting(client, id)).rejects.toThrow(ForbiddenError);
    await expect(setBotFeedbackEnabled(client, id, true)).rejects.toThrow(ForbiddenError);
    await expect(getFeedbackSetting(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(getFeedbackSetting(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
    await expect(setBotFeedbackEnabled(admin, "not-a-uuid", true)).rejects.toThrow(NotFoundError);
    expect(await botFeedbackEnabled("not-a-uuid")).toBeNull();
    expect(await botFeedbackEnabled(randomUUID())).toBeNull();
    expect(await botFeedbackEnabled(id)).toBe(false);
    expect(await actionsOf(id)).toEqual(["bot.create"]);
  });
});

describe("botsOfClients", () => {
  it("gives each client its newest bots up to the limit and its total, the same as listBots", async () => {
    const [a, b, none] = [await newClient(), await newClient(), await newClient()];
    const ofA = [await newBot(a, "a1"), await newBot(a, "a2"), await newBot(a, "a3"), await newBot(a, "a4")];
    const ofB = [await newBot(b, "b1")];
    await setAdminStatus(admin, ofA[3] as string, "paused");

    const found = await botsOfClients(admin, { clientIds: [a, b, none, randomUUID()], perClient: 3 });
    expect(Object.keys(found).toSorted()).toEqual([a, b].toSorted());
    expect(found[a]?.total).toBe(4);
    expect(found[a]?.items.map((bot) => bot.name)).toEqual(["a4", "a3", "a2"]);
    expect(found[b]?.items.map((bot) => bot.id)).toEqual(ofB);
    expect(found[b]?.total).toBe(1);
    for (const id of [a, b]) {
      const page = await listBots(admin, { clientId: id, limit: 3 });
      expect(found[id]).toEqual({ items: page.items, total: page.total });
    }
  });

  it("gives a client user only its own client's bots, whatever ids it names", async () => {
    const [a, b] = [await newClient(), await newClient()];
    await newBot(a, "mine");
    await newBot(b, "theirs");
    const found = await botsOfClients(asClient(a), { clientIds: [a, b], perClient: 3 });
    expect(Object.keys(found)).toEqual([a]);
    expect(found[a]?.items.map((bot) => bot.name)).toEqual(["mine"]);
    expect(await botsOfClients(asClient(a), { clientIds: [b], perClient: 3 })).toEqual({});
  });

  it("answers nothing for no ids or a malformed one, and refuses bad limits and too many ids", async () => {
    expect(await botsOfClients(admin, { clientIds: [], perClient: 3 })).toEqual({});
    expect(await botsOfClients(admin, { clientIds: ["not-a-uuid"], perClient: 3 })).toEqual({});
    await expect(botsOfClients(admin, { clientIds: [], perClient: 0 })).rejects.toThrow(InvalidInputError);
    await expect(botsOfClients(admin, { clientIds: Array.from({ length: 201 }, () => randomUUID()), perClient: 3 })).rejects.toThrow(InvalidInputError);
  });
});

describe("agentModels", () => {
  it("gives the model of each bot named, the same as getAgentSettings, leaving out unknown and malformed ids", async () => {
    const clientId = await newClient();
    const [a, b] = [await newBot(clientId, "a", { model: "openai/gpt-5.5", fallbackModels: [] }), await newBot(clientId, "b", { model: "x-ai/grok-4.7", fallbackModels: [] })];
    const found = await agentModels(admin, { botIds: [a, b, randomUUID(), "not-a-uuid"] });
    expect(found).toEqual({ [a]: "openai/gpt-5.5", [b]: "x-ai/grok-4.7" });
    expect((await getAgentSettings(admin, a))?.model).toBe(found[a]);
    expect(await agentModels(admin, { botIds: [] })).toEqual({});
  });

  it("is for the admin only", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    await expect(agentModels(asClient(clientId), { botIds: [id] })).rejects.toThrow(ForbiddenError);
  });
});
