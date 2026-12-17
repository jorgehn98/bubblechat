import { and, count, desc, eq, ilike, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { clientStatus } from "@/cores/clients";
import { record } from "@/platform/audit";
import { containsPattern, getDb, type Executor } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import type { VisitorLanguage } from "@/platform/i18n";

import {
  agentPatchSchema,
  botLanguagesSchema,
  checkFallbacks,
  createBotSchema,
  defaultFirst,
  type AgentConfigPatch,
  type BotLanguagesInput,
  type CreateBotInput,
} from "./internal/rules";
import { botBots } from "./schema";
import type { ReasoningEffort } from "@/cores/models";

export type BotStatus = "active" | "paused";

/** What every reader of a bot may see: never the prompt, the model or the fallbacks. */
export interface Bot {
  id: string;
  clientId: string;
  name: string;
  status: BotStatus;
  createdAt: Date;
}

/** The visitor languages a bot offers (BOT-D14). */
export interface BotLanguages {
  /** The active ones: the default first, then the rest in the catalogue's order. */
  languages: VisitorLanguage[];
  defaultLanguage: VisitorLanguage;
}

/** The agent's configuration: admin only, and loaded only for the admin. */
export interface AgentSettings {
  systemPrompt: string;
  model: string;
  fallbackModels: string[];
  zdr: boolean;
  /** Null in each of these is "not set": nothing is sent to the model and nothing is applied (BOT-D12). */
  reasoningEffort: ReasoningEffort | null;
  maxOutputTokens: number | null;
  turnTimeoutSeconds: number | null;
  toolTimeoutSeconds: number | null;
  maxSteps: number | null;
  maxToolCalls: number | null;
  /** Only this many of the newest messages of the conversation go to the model; null sends them all (AGT-D4). */
  historyMessages: number | null;
  /** Most calls at once to each of the bot's MCP servers; null puts no limit (TOL-D19). */
  mcpConcurrentCalls: number | null;
  /** The OpenRouter provider slug the bot pins for its models; null lets OpenRouter choose (BOT-D13). */
  provider: string | null;
  /** With a provider: only that one, rather than that one first. Always false without one. */
  providerOnly: boolean;
  /** The only hosts whose pictures the widget loads in an answer; empty shows none (BOT-D15). */
  imageHosts: string[];
}

const listSchema = z.strictObject({
  clientId: z.string().max(128).optional(),
  search: z.string().trim().max(120, "too_long").optional(),
  status: z.enum(["active", "paused", "all"]).default("all"),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListBotsInput = z.input<typeof listSchema>;

const columns = {
  id: botBots.id,
  clientId: botBots.clientId,
  name: botBots.name,
  status: botBots.status,
  createdAt: botBots.createdAt,
};

const agentColumns = {
  systemPrompt: botBots.systemPrompt,
  model: botBots.model,
  fallbackModels: botBots.fallbackModels,
  zdr: botBots.zdr,
  reasoningEffort: botBots.reasoningEffort,
  maxOutputTokens: botBots.maxOutputTokens,
  turnTimeoutSeconds: botBots.turnTimeoutSeconds,
  toolTimeoutSeconds: botBots.toolTimeoutSeconds,
  maxSteps: botBots.maxSteps,
  maxToolCalls: botBots.maxToolCalls,
  historyMessages: botBots.historyMessages,
  mcpConcurrentCalls: botBots.mcpConcurrentCalls,
  provider: botBots.provider,
  providerOnly: botBots.providerOnly,
  imageHosts: botBots.imageHosts,
};

const languageColumns = { languages: botBots.languages, defaultLanguage: botBots.defaultLanguage };

/** The stored languages (in the catalogue's order) as readers get them. */
const toLanguages = (row: { languages: VisitorLanguage[]; defaultLanguage: VisitorLanguage }): BotLanguages => ({
  languages: defaultFirst(row.languages, row.defaultLanguage),
  defaultLanguage: row.defaultLanguage,
});

const subject = (id: string, clientId: string) => ({ type: "bot", id, clientId });

/** Runs a command on one bot, locked; a malformed or unknown id is NotFoundError. */
async function withBot<T>(
  id: string,
  run: (tx: Executor, bot: Bot & AgentSettings & BotLanguages & { feedbackEnabled: boolean }) => Promise<T>,
): Promise<T> {
  if (!isUuid(id)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    const [bot] = await tx
      .select({ ...columns, ...agentColumns, ...languageColumns, feedbackEnabled: botBots.feedbackEnabled })
      .from(botBots)
      .where(eq(botBots.id, id))
      .for("update");
    if (!bot) throw new NotFoundError();
    return run(tx, bot);
  });
}

/**
 * Creates a bot for an active client. An unknown or malformed client is NotFoundError;
 * an archived one is ConflictError("client_archived").
 */
export async function createBot(scope: Scope, input: CreateBotInput): Promise<{ id: string }> {
  assertAdmin(scope);
  const { clientId, ...agent } = parseInput(createBotSchema, input);
  checkFallbacks(agent.model, agent.fallbackModels);
  const status = await clientStatus(clientId);
  if (status === null) throw new NotFoundError();
  if (status === "archived") throw new ConflictError("client_archived");
  return getDb().transaction(async (tx) => {
    const [created] = await tx
      .insert(botBots)
      .values({ clientId, ...agent })
      .returning({ id: botBots.id });
    if (!created) throw new Error("insert returned no row");
    await record(
      actorOf(scope),
      subject(created.id, clientId),
      { action: "bot.create", fields: ["name", "systemPrompt", "model", "fallbackModels", "zdr"] },
      tx,
    );
    return { id: created.id };
  });
}

/** Changes the given fields of the agent; absent ones keep their value. Changing nothing records nothing. */
export async function updateAgentConfig(scope: Scope, id: string, input: AgentConfigPatch): Promise<void> {
  assertAdmin(scope);
  const patch = parseInput(agentPatchSchema, input);
  await withBot(id, async (tx, bot) => {
    const next: AgentSettings = {
      systemPrompt: patch.systemPrompt ?? bot.systemPrompt,
      model: patch.model ?? bot.model,
      fallbackModels: patch.fallbackModels ?? bot.fallbackModels,
      zdr: patch.zdr ?? bot.zdr,
      // Absent keeps the stored value; null clears it.
      reasoningEffort: patch.reasoningEffort === undefined ? bot.reasoningEffort : patch.reasoningEffort,
      maxOutputTokens: patch.maxOutputTokens === undefined ? bot.maxOutputTokens : patch.maxOutputTokens,
      turnTimeoutSeconds: patch.turnTimeoutSeconds === undefined ? bot.turnTimeoutSeconds : patch.turnTimeoutSeconds,
      toolTimeoutSeconds: patch.toolTimeoutSeconds === undefined ? bot.toolTimeoutSeconds : patch.toolTimeoutSeconds,
      maxSteps: patch.maxSteps === undefined ? bot.maxSteps : patch.maxSteps,
      maxToolCalls: patch.maxToolCalls === undefined ? bot.maxToolCalls : patch.maxToolCalls,
      historyMessages: patch.historyMessages === undefined ? bot.historyMessages : patch.historyMessages,
      mcpConcurrentCalls: patch.mcpConcurrentCalls === undefined ? bot.mcpConcurrentCalls : patch.mcpConcurrentCalls,
      provider: patch.provider === undefined ? bot.provider : patch.provider,
      providerOnly: patch.providerOnly ?? bot.providerOnly,
      imageHosts: patch.imageHosts ?? bot.imageHosts,
    };
    // Without a provider there is nothing to allow alone: clearing it clears «only» too.
    if (next.provider === null) next.providerOnly = false;
    checkFallbacks(next.model, next.fallbackModels);
    const changed = (Object.keys(next) as (keyof AgentSettings)[]).filter(
      (field) => JSON.stringify(next[field]) !== JSON.stringify(bot[field]),
    );
    if (changed.length === 0) return;
    await tx
      .update(botBots)
      .set({ ...Object.fromEntries(changed.map((field) => [field, next[field]])), updatedAt: sql`now()` })
      .where(eq(botBots.id, id));
    await record(actorOf(scope), subject(id, bot.clientId), { action: "bot.update_agent", fields: changed }, tx);
  });
}

/** Pauses or reactivates a bot. Setting the status it already has changes nothing and records nothing. */
export async function setAdminStatus(scope: Scope, id: string, status: BotStatus): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(z.enum(["active", "paused"]), status);
  await withBot(id, async (tx, bot) => {
    if (bot.status === wanted) return;
    await tx.update(botBots).set({ status: wanted, updatedAt: sql`now()` }).where(eq(botBots.id, id));
    await record(
      actorOf(scope),
      subject(id, bot.clientId),
      { action: wanted === "paused" ? "bot.pause" : "bot.resume", fields: ["status"] },
      tx,
    );
  });
}

/**
 * Sets the visitor languages a bot offers and its default, for the admin only (BOT-D14). The languages are stored in
 * the catalogue's order; an invalid choice is InvalidInputError and changes nothing. Setting what it already has
 * records nothing; a change is audited by field name.
 */
export async function setBotLanguages(scope: Scope, id: string, input: BotLanguagesInput): Promise<void> {
  assertAdmin(scope);
  const next = parseInput(botLanguagesSchema, input);
  await withBot(id, async (tx, bot) => {
    const changed: (keyof BotLanguages)[] = [];
    // `bot.languages` is the stored list as read: in the catalogue's order, as `next.languages`.
    if (JSON.stringify(next.languages) !== JSON.stringify(bot.languages)) changed.push("languages");
    if (next.defaultLanguage !== bot.defaultLanguage) changed.push("defaultLanguage");
    if (changed.length === 0) return;
    await tx.update(botBots).set({ ...next, updatedAt: sql`now()` }).where(eq(botBots.id, id));
    await record(actorOf(scope), subject(id, bot.clientId), { action: "bot.update_languages", fields: changed }, tx);
  });
}

/**
 * Bots, newest first: the admin sees all (or one client's), a client user only its own. A
 * `clientId` filter naming another client gets the same empty page as a client without bots.
 */
export async function listBots(scope: Scope, input: ListBotsInput): Promise<Page<Bot>> {
  const { clientId, search, status, cursor, limit } = parseInput(listSchema, input);
  const visibleTo = scope.kind === "client" ? scope.clientId : undefined;
  const wanted = visibleTo ?? clientId;
  if (clientId !== undefined && (!isUuid(clientId) || (visibleTo !== undefined && clientId !== visibleTo))) {
    return { items: [], nextCursor: null, total: 0 };
  }
  const filter = and(
    wanted === undefined ? undefined : eq(botBots.clientId, wanted),
    status === "all" ? undefined : eq(botBots.status, status),
    search ? ilike(botBots.name, containsPattern(search)) : undefined,
  );
  // A cursor of a client user names its client, so another one cannot replay it.
  const scopeKey = visibleTo;
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ ...columns, cursorAt: cursorAt(botBots.createdAt) })
      .from(botBots)
      .where(and(filter, afterCursor(botBots.createdAt, botBots.id, cursor, scopeKey, isUuid)))
      .orderBy(desc(botBots.createdAt), desc(botBots.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(botBots).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...bot }) => bot, scopeKey);
}

/**
 * One bot with its visitor languages: the admin sees any, a client user only its own (who edits the appearance texts
 * of each language); anything else is null, like a missing id.
 */
export async function getBot(scope: Scope, id: string): Promise<(Bot & BotLanguages) | null> {
  if (!isUuid(id)) return null;
  const [bot] = await getDb()
    .select({ ...columns, ...languageColumns })
    .from(botBots)
    .where(and(eq(botBots.id, id), scope.kind === "client" ? eq(botBots.clientId, scope.clientId) : undefined));
  return bot ? { ...bot, ...toLanguages(bot) } : null;
}

/** The agent of a bot, for the admin only: the data layer never loads it for a client user. */
export async function getAgentSettings(scope: Scope, id: string): Promise<AgentSettings | null> {
  assertAdmin(scope);
  if (!isUuid(id)) return null;
  const [settings] = await getDb().select(agentColumns).from(botBots).where(eq(botBots.id, id));
  return settings ?? null;
}

/**
 * What `agent` needs to run a turn, read by bot id alone (the widget has no scope): the owner, the
 * status and the agent's settings. Null for a malformed or unknown id. Never for panel surfaces,
 * which read the settings with `getAgentSettings` and its admin check (BOT-D8).
 */
export async function agentConfig(botId: string): Promise<(AgentSettings & { clientId: string; status: BotStatus }) | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb()
    .select({ clientId: botBots.clientId, status: botBots.status, ...agentColumns })
    .from(botBots)
    .where(eq(botBots.id, botId));
  return bot ?? null;
}

/** The owner and the administrative status of a bot, for `publication`; null for a malformed or unknown id. */
export async function botStatus(botId: string): Promise<{ clientId: string; status: BotStatus } | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select({ clientId: botBots.clientId, status: botBots.status }).from(botBots).where(eq(botBots.id, botId));
  return bot ?? null;
}

/**
 * The name of a bot, for higher cores that put it in what they send out (`leads` in its webhook),
 * read by id with no scope: their jobs have no session (BOT-D9). Null for a malformed or unknown id.
 */
export async function botName(botId: string): Promise<string | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select({ name: botBots.name }).from(botBots).where(eq(botBots.id, botId));
  return bot?.name ?? null;
}

/**
 * The visitor languages of a bot, read by id with no scope, for higher cores that serve the widget or its turns
 * (`appearances`, `leads`): the widget has no session (BOT-D14). Null for a malformed or unknown id.
 */
export async function botLanguages(botId: string): Promise<BotLanguages | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select(languageColumns).from(botBots).where(eq(botBots.id, botId));
  return bot ? toLanguages(bot) : null;
}

/**
 * Whether a bot shows thumbs up/down under its answers, read by id with no scope: `appearances` puts it in the
 * public configuration. Null for a malformed or unknown id.
 */
export async function botFeedbackEnabled(botId: string): Promise<boolean | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select({ feedbackEnabled: botBots.feedbackEnabled }).from(botBots).where(eq(botBots.id, botId));
  return bot?.feedbackEnabled ?? null;
}

/** The admin's read of a bot's response-feedback setting. Admin only; an unknown or malformed id is NotFoundError. */
export async function getFeedbackSetting(scope: Scope, id: string): Promise<{ enabled: boolean }> {
  assertAdmin(scope);
  if (!isUuid(id)) throw new NotFoundError();
  const [bot] = await getDb().select({ feedbackEnabled: botBots.feedbackEnabled }).from(botBots).where(eq(botBots.id, id));
  if (!bot) throw new NotFoundError();
  return { enabled: bot.feedbackEnabled };
}

/**
 * Turns response feedback on or off for a bot, for the admin only. A boolean is required; setting the stored value
 * changes nothing and records nothing. A change is audited by field name, never the value.
 */
export async function setBotFeedbackEnabled(scope: Scope, id: string, enabled: boolean): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(z.boolean("invalid"), enabled);
  await withBot(id, async (tx, bot) => {
    if (bot.feedbackEnabled === wanted) return;
    await tx.update(botBots).set({ feedbackEnabled: wanted, updatedAt: sql`now()` }).where(eq(botBots.id, id));
    await record(actorOf(scope), subject(id, bot.clientId), { action: "bot.update_feedback", fields: ["feedbackEnabled"] }, tx);
  });
}

/**
 * The hosts whose pictures the widget may load in the answers of a bot, read by id with no scope: `appearances` puts
 * them in the public configuration (BOT-D15). Null for a malformed or unknown id.
 */
export async function botImageHosts(botId: string): Promise<string[] | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select({ imageHosts: botBots.imageHosts }).from(botBots).where(eq(botBots.id, botId));
  return bot?.imageHosts ?? null;
}

/** The client a bot belongs to, for higher cores that must copy it; null if the bot does not exist. */
export async function ownerOf(botId: string): Promise<{ clientId: string } | null> {
  if (!isUuid(botId)) return null;
  const [bot] = await getDb().select({ clientId: botBots.clientId }).from(botBots).where(eq(botBots.id, botId));
  return bot ?? null;
}

/** Most ids one grouped read may name: the pages of the panel have 100 rows at most. */
const MAX_GROUP_IDS = 200;

/** `ownerOf` for a list of bots, in one read: client id by bot id. A malformed or unknown id is absent. */
export async function ownersOf(botIds: readonly string[]): Promise<Record<string, string>> {
  const named = botIds.filter(isUuid);
  if (named.length === 0) return {};
  const rows = await getDb().select({ id: botBots.id, clientId: botBots.clientId }).from(botBots).where(inArray(botBots.id, named));
  return Object.fromEntries(rows.map((bot) => [bot.id, bot.clientId]));
}

const ofClientsSchema = z.strictObject({
  clientIds: z.array(z.string().max(128)).max(MAX_GROUP_IDS),
  perClient: pageLimitSchema,
});

export type BotsOfClientsInput = z.input<typeof ofClientsSchema>;

/**
 * The newest bots of each named client (up to `perClient`, in the order of `listBots`) and how many it
 * has in all, in one read for a whole page of clients. A client user only gets its own client, whatever
 * ids it names. A client with no bots is absent (read it as no items and total 0); a malformed id gets
 * nothing, like an unknown one or one the scope cannot see.
 */
export async function botsOfClients(scope: Scope, input: BotsOfClientsInput): Promise<Record<string, { items: Bot[]; total: number }>> {
  const { clientIds, perClient } = parseInput(ofClientsSchema, input);
  const named = clientIds.filter(isUuid);
  if (named.length === 0) return {};
  const db = getDb();
  const ranked = db
    .select({
      ...columns,
      total: sql<number>`(count(*) over (partition by ${botBots.clientId}))::int`.as("total"),
      position: sql<number>`(row_number() over (partition by ${botBots.clientId} order by ${botBots.createdAt} desc, ${botBots.id} desc))::int`.as("position"),
    })
    .from(botBots)
    .where(and(inArray(botBots.clientId, named), scope.kind === "client" ? eq(botBots.clientId, scope.clientId) : undefined))
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.position, perClient)).orderBy(ranked.clientId, ranked.position);
  const found: Record<string, { items: Bot[]; total: number }> = {};
  for (const { total, position: _position, ...bot } of rows) (found[bot.clientId] ??= { items: [], total }).items.push(bot);
  return found;
}

const modelsSchema = z.strictObject({ botIds: z.array(z.string().max(128)).max(MAX_GROUP_IDS) });

/**
 * The model of each named bot, for the admin only (as `getAgentSettings`), in one read for a whole page
 * of bots. A malformed or unknown id is absent.
 */
export async function agentModels(scope: Scope, input: z.input<typeof modelsSchema>): Promise<Record<string, string>> {
  assertAdmin(scope);
  const named = parseInput(modelsSchema, input).botIds.filter(isUuid);
  if (named.length === 0) return {};
  const rows = await getDb().select({ id: botBots.id, model: botBots.model }).from(botBots).where(inArray(botBots.id, named));
  return Object.fromEntries(rows.map((row) => [row.id, row.model]));
}
