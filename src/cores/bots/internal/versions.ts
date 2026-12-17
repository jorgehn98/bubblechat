import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { afterCursor, cursorAt, isNumericId, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { assertAdmin, isUuid, InvalidInputError, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import type { AgentSettings } from "./types";
import { botBots, botAgentVersions } from "../schema";
import {
  AGENT_CONFIG_FIELDS,
  AGENT_SNAPSHOT_VERSION,
  parseAgentSnapshot,
  type AgentConfigField,
} from "./rules";

export type AgentVersionOrigin = "initial" | "created" | "updated" | "restored";

export interface AgentVersionSummary {
  id: string;
  createdAt: Date;
  actor: { type: "admin" | "system"; id: string };
  origin: AgentVersionOrigin;
  restoredFrom: string | null;
  changedFields: AgentConfigField[];
  matchesCurrent: boolean;
}

export interface AgentVersion extends AgentVersionSummary {
  settings: AgentSettings;
}

interface VersionActor {
  type: "admin" | "system";
  id: string;
}

export interface AgentVersionInput {
  botId: string;
  settings: AgentSettings;
  actor: VersionActor;
  origin: AgentVersionOrigin;
  changedFields: readonly AgentConfigField[];
  restoredFrom?: number | null;
}

/** The same column selection as bots.ts: this internal module cannot import bots.ts at runtime without a cycle. */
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

/** Saves a complete snapshot in the transaction that changed the bot (BOT-D16). */
export async function recordAgentVersion(tx: Executor, input: AgentVersionInput): Promise<void> {
  await tx.insert(botAgentVersions).values({
    botId: input.botId,
    actorType: input.actor.type,
    actorId: input.actor.id,
    origin: input.origin,
    restoredFrom: input.restoredFrom ?? null,
    changedFields: [...input.changedFields],
    schemaVersion: AGENT_SNAPSHOT_VERSION,
    settings: input.settings,
  });
}

const listSchema = z.strictObject({
  botId: z.string().max(128),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListAgentVersionsInput = z.input<typeof listSchema>;

const summaryFromRow = (row: {
  id: number;
  createdAt: Date;
  actorType: "admin" | "system";
  actorId: string;
  origin: AgentVersionOrigin;
  restoredFrom: number | null;
  changedFields: AgentConfigField[];
  matchesCurrent: boolean;
}): AgentVersionSummary => ({
  id: String(row.id),
  createdAt: row.createdAt,
  actor: { type: row.actorType, id: row.actorId },
  origin: row.origin,
  restoredFrom: row.restoredFrom === null ? null : String(row.restoredFrom),
  changedFields: row.changedFields,
  matchesCurrent: row.matchesCurrent,
});

/**
 * The versions of a bot, newest first, for the admin only (BOT-D16). Only metadata is returned; the match with the
 * current configuration is a jsonb equality computed by the database, so no prompt is loaded per row. A malformed or
 * unknown bot is an empty page like any list without matches.
 */
export async function listAgentVersions(scope: Scope, input: ListAgentVersionsInput): Promise<Page<AgentVersionSummary>> {
  assertAdmin(scope);
  const { botId, cursor, limit } = parseInput(listSchema, input);
  if (!isUuid(botId)) return { items: [], nextCursor: null, total: 0 };
  const db = getDb();
  const [currentRows, [totalRow]] = await Promise.all([
    db.select(agentColumns).from(botBots).where(eq(botBots.id, botId)),
    db.select({ total: count() }).from(botAgentVersions).where(eq(botAgentVersions.botId, botId)),
  ]);
  const current = currentRows[0];
  const matchesCurrent = current
    ? sql<boolean>`${botAgentVersions.settings} = ${JSON.stringify(current)}::jsonb`
    : sql<boolean>`false`;
  const filter = eq(botAgentVersions.botId, botId);
  const rows = await db
    .select({
      id: botAgentVersions.id,
      createdAt: botAgentVersions.createdAt,
      actorType: botAgentVersions.actorType,
      actorId: botAgentVersions.actorId,
      origin: botAgentVersions.origin,
      restoredFrom: botAgentVersions.restoredFrom,
      changedFields: botAgentVersions.changedFields,
      matchesCurrent,
      cursorAt: cursorAt(botAgentVersions.createdAt),
    })
    .from(botAgentVersions)
    .where(and(filter, afterCursor(botAgentVersions.createdAt, botAgentVersions.id, cursor, botId, isNumericId)))
    .orderBy(desc(botAgentVersions.createdAt), desc(botAgentVersions.id))
    .limit(limit + 1);
  return toPage(
    rows,
    limit,
    totalRow?.total ?? 0,
    ({ cursorAt: _cursor, ...row }) => summaryFromRow(row),
    botId,
  );
}

/** A stored bigint version id as a safe number; malformed values are null and read like a missing version. */
function parseVersionId(versionId: string): number | null {
  if (typeof versionId !== "string" || !/^[1-9]\d*$/.test(versionId)) return null;
  const id = Number(versionId);
  return Number.isSafeInteger(id) && String(id) === versionId ? id : null;
}

const sameSettings = (a: AgentSettings, b: AgentSettings): boolean =>
  AGENT_CONFIG_FIELDS.every((field) => JSON.stringify(a[field]) === JSON.stringify(b[field]));

/**
 * One version with its validated snapshot, for the admin only (BOT-D16). A malformed, unknown or foreign version, or
 * one whose snapshot does not validate under the current schema version, is null.
 */
export async function getAgentVersion(scope: Scope, botId: string, versionId: string): Promise<AgentVersion | null> {
  assertAdmin(scope);
  const id = parseVersionId(versionId);
  if (!isUuid(botId) || id === null) return null;
  const db = getDb();
  const [[row], [current]] = await Promise.all([
    db
      .select({
        id: botAgentVersions.id,
        createdAt: botAgentVersions.createdAt,
        actorType: botAgentVersions.actorType,
        actorId: botAgentVersions.actorId,
        origin: botAgentVersions.origin,
        restoredFrom: botAgentVersions.restoredFrom,
        changedFields: botAgentVersions.changedFields,
        schemaVersion: botAgentVersions.schemaVersion,
        settings: botAgentVersions.settings,
      })
      .from(botAgentVersions)
      .where(and(eq(botAgentVersions.id, id), eq(botAgentVersions.botId, botId))),
    db.select(agentColumns).from(botBots).where(eq(botBots.id, botId)),
  ]);
  if (!row || !current) return null;
  let settings: AgentSettings;
  try {
    settings = parseAgentSnapshot(row.schemaVersion, row.settings);
  } catch (error) {
    if (error instanceof InvalidInputError) return null;
    throw error;
  }
  return {
    ...summaryFromRow({ ...row, matchesCurrent: sameSettings(settings, current) }),
    settings,
  };
}

/**
 * Restores a version's complete configuration into bot_bots and appends a new version that points to it, in one
 * transaction that locks the bot row (BOT-D16). Restoring what is already current is a no-op; a version that does
 * not validate changes nothing. Returns nothing; the admin-only command is registered as scopedExempt.
 */
export async function restoreAgentVersion(scope: Scope, botId: string, versionId: string): Promise<void> {
  assertAdmin(scope);
  const id = parseVersionId(versionId);
  if (!isUuid(botId) || id === null) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [bot] = await tx
      .select({ id: botBots.id, clientId: botBots.clientId, ...agentColumns })
      .from(botBots)
      .where(eq(botBots.id, botId))
      .for("update");
    if (!bot) throw new NotFoundError();
    const [version] = await tx
      .select({
        id: botAgentVersions.id,
        schemaVersion: botAgentVersions.schemaVersion,
        settings: botAgentVersions.settings,
      })
      .from(botAgentVersions)
      .where(and(eq(botAgentVersions.id, id), eq(botAgentVersions.botId, botId)));
    if (!version) throw new NotFoundError();
    const restored = parseAgentSnapshot(version.schemaVersion, version.settings);
    const current: AgentSettings = {
      systemPrompt: bot.systemPrompt,
      model: bot.model,
      fallbackModels: bot.fallbackModels,
      zdr: bot.zdr,
      reasoningEffort: bot.reasoningEffort,
      maxOutputTokens: bot.maxOutputTokens,
      turnTimeoutSeconds: bot.turnTimeoutSeconds,
      toolTimeoutSeconds: bot.toolTimeoutSeconds,
      maxSteps: bot.maxSteps,
      maxToolCalls: bot.maxToolCalls,
      historyMessages: bot.historyMessages,
      mcpConcurrentCalls: bot.mcpConcurrentCalls,
      provider: bot.provider,
      providerOnly: bot.providerOnly,
      imageHosts: bot.imageHosts,
    };
    const changed = AGENT_CONFIG_FIELDS.filter(
      (field) => JSON.stringify(restored[field]) !== JSON.stringify(current[field]),
    );
    if (changed.length === 0) return;
    const actor: VersionActor = { type: "admin", id: scope.userId };
    await tx
      .update(botBots)
      .set({ ...Object.fromEntries(changed.map((field) => [field, restored[field]])), updatedAt: sql`now()` })
      .where(eq(botBots.id, botId));
    await recordAgentVersion(tx, {
      botId,
      settings: restored,
      actor,
      origin: "restored",
      changedFields: changed,
      restoredFrom: version.id,
    });
    await record(actor, { type: "bot", id: bot.id, clientId: bot.clientId }, { action: "bot.restore_agent", fields: changed }, tx);
  });
}
