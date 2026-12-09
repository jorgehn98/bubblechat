import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { internalHosts } from "@/cores/instance";
import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";
import { headersInputSchema, toStoredHeaders, viewHeaders, type HeaderInput } from "@/platform/outbound";

import type { McpServerConfig, McpServerSummary, McpToolEntry } from "./internal/contract";
import { breaker } from "./internal/breaker";
import { exposedNameOf } from "./internal/mcp-cache";
import { mcpHeaderAad } from "./internal/mcp-client";
import { activeCount, takenNames } from "./internal/names";
import { TOOL_LIMITS } from "./internal/limits";
import { lockBot, visibleBot } from "./internal/store";
import { attempt, checkUrl, originOf } from "./internal/validation";
import { tolMcpServers } from "./schema";

export type McpServerRow = typeof tolMcpServers.$inferSelect;

export interface McpServerInput {
  /** Absent creates the server; the id of a server of this bot updates it. */
  id?: string;
  /** What the model's tool names start with: `^[a-z][a-z0-9]{0,11}$`, unique among the bot's servers. */
  prefix: string;
  url: string;
  /** A secret sent without a value keeps the stored one, unless the URL's scheme, host or port changed (then `secrets_reentry_required`). */
  headers: HeaderInput[];
  /** 1,000 to 20,000; 10,000 when absent. */
  timeoutMs?: number;
  enabled: boolean;
}

const upsertSchema = z.strictObject({
  id: z.string().optional(),
  prefix: z.string().trim().regex(TOOL_LIMITS.prefixPattern, "invalid"),
  url: z.string().trim().min(1, "required").max(TOOL_LIMITS.urlMax, "too_long"),
  headers: headersInputSchema,
  timeoutMs: z.number().int().min(TOOL_LIMITS.timeoutMs.min, "invalid").max(TOOL_LIMITS.timeoutMs.max, "invalid").optional(),
  enabled: z.boolean(),
});

const optionsSchema = z.strictObject({
  enabled: z.boolean(),
  personalData: z.boolean(),
  recordFields: z.array(z.string()).max(TOOL_LIMITS.maxProperties, "too_many"),
  fingerprint: z.string().max(128).optional(),
});

export interface McpToolOptions {
  enabled: boolean;
  personalData: boolean;
  /** Top-level properties of the tool's input schema whose value the call log keeps. */
  recordFields: string[];
  /**
   * The fingerprint of the entry as the admin saw it (`getMcpServer`). Required to turn a tool on; a different one is
   * `enabled: stale`. A tool that stays on may omit it, but a fingerprint that is sent must be the current one.
   */
  fingerprint?: string;
}

export const mcpSubject = (serverId: string, clientId: string) => ({ type: "mcp_server", id: serverId, clientId });

/** The row of a server the scope may see; a malformed id, an unknown one and one of a bot it cannot see are all NotFoundError. */
export async function loadServer(scope: AdminScope, id: string): Promise<McpServerRow> {
  if (!isUuid(id)) throw new NotFoundError();
  const [server] = await getDb().select().from(tolMcpServers).where(eq(tolMcpServers.id, id));
  if (!server) throw new NotFoundError();
  await visibleBot(scope, server.botId);
  return server;
}

/**
 * Names and support of every tool after the prefix or the taken names changed: a tool whose name now collides stops
 * being supported (and so enabled), and one that collided and no longer does is supported again, but off.
 */
function renamed(tools: readonly McpToolEntry[], prefix: string, taken: ReadonlySet<string>): McpToolEntry[] {
  const used = new Set<string>();
  return tools.map((tool) => {
    const exposedName = exposedNameOf(prefix, tool.remoteName);
    // Unsupported for its schema it stays; one that only collided (`name_conflict`) may be fine now.
    const fits = tool.supported || tool.reason === "name_conflict";
    const conflict = fits && (taken.has(exposedName) || used.has(exposedName));
    const supported = fits && !conflict;
    if (supported) used.add(exposedName);
    const { reason: _reason, ...rest } = tool;
    const reason = supported ? undefined : conflict ? ("name_conflict" as const) : tool.reason;
    return { ...rest, exposedName, supported, enabled: tool.enabled && supported, ...(reason && { reason }) };
  });
}

/**
 * Creates or updates an MCP server of a bot. The URL is checked against the SSRF policy and the instance's internal
 * hosts, and the prefix, the limit of 5 servers per bot and the headers are checked under the bot's lock. A secret
 * header's value is encrypted and never read back; if the URL's scheme, host or port changes, the stored secrets are
 * dropped and each must be typed again (`headers.<i>.value: secrets_reentry_required`). Any change of URL empties the cache
 * (the tools, what the last refresh negotiated and the last error) and resets the server's switch: a different endpoint
 * is a different server until it is listed and approved again. A new prefix renames the tools. Saving without a change writes nothing. Returns the server's id. Admin only.
 */
export async function upsertMcpServer(scope: Scope, botId: string, input: McpServerInput): Promise<{ id: string }> {
  assertAdmin(scope);
  const wanted = parseInput(upsertSchema, input);
  const { clientId } = await visibleBot(scope, botId);
  const errors: Record<string, string> = {};
  const hosts = await internalHosts();
  const url = attempt(errors, () => checkUrl(wanted.url, hosts));
  if (wanted.id !== undefined && !isUuid(wanted.id)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    let existing: McpServerRow | undefined;
    if (wanted.id !== undefined) {
      [existing] = await tx.select().from(tolMcpServers).where(and(eq(tolMcpServers.id, wanted.id), eq(tolMcpServers.botId, botId))).for("update");
      if (!existing) throw new NotFoundError();
    }
    const serverId = existing?.id ?? randomUUID();
    const [samePrefix] = await tx
      .select({ id: tolMcpServers.id })
      .from(tolMcpServers)
      .where(and(eq(tolMcpServers.botId, botId), eq(tolMcpServers.prefix, wanted.prefix), ne(tolMcpServers.id, serverId)));
    if (samePrefix) errors.prefix = "duplicate";
    if (!existing) {
      const [servers] = await tx.select({ total: count() }).from(tolMcpServers).where(eq(tolMcpServers.botId, botId));
      if ((servers?.total ?? 0) >= TOOL_LIMITS.maxServers) errors.servers = "too_many";
    }
    const newOrigin = existing !== undefined && url !== undefined && originOf(existing.url) !== originOf(url);
    const headers = attempt(errors, () =>
      toStoredHeaders(wanted.headers, newOrigin ? [] : (existing?.headers ?? []), mcpHeaderAad(serverId), newOrigin ? "secrets_reentry_required" : "required"),
    );
    if (Object.keys(errors).length > 0 || url === undefined || !headers) throw new InvalidInputError(errors);

    let tools = existing?.tools ?? [];
    // A different endpoint is a different server: what was cached and learned about the old one goes, and the admin lists
    // and approves again. (The switch of the old one goes too: it was about that server.)
    const moved = existing !== undefined && existing.url !== url;
    if (existing && !moved && existing.prefix !== wanted.prefix) tools = renamed(tools, wanted.prefix, await takenNames(tx, botId));
    if (moved) tools = [];
    const next = {
      prefix: wanted.prefix,
      url,
      headers,
      timeoutMs: wanted.timeoutMs ?? TOOL_LIMITS.timeoutMs.default,
      enabled: wanted.enabled,
    };
    if (!existing) {
      await tx.insert(tolMcpServers).values({ id: serverId, botId, clientId, ...next, createdBy: scope.userId, updatedBy: scope.userId });
      await record(actorOf(scope), mcpSubject(serverId, clientId), { action: "tools.create_mcp_server", fields: [] }, tx);
      return { id: serverId };
    }
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((field) => !isDeepStrictEqual(next[field], existing[field]));
    if (changed.length === 0) return { id: serverId };
    await tx
      .update(tolMcpServers)
      .set({
        ...next,
        tools,
        ...(moved && { protocolVersion: null, serverName: null, serverVersion: null, refreshedAt: null, lastErrorCode: null, lastErrorAt: null }),
        updatedBy: scope.userId,
        updatedAt: new Date(),
      })
      .where(eq(tolMcpServers.id, serverId));
    await record(actorOf(scope), mcpSubject(serverId, clientId), { action: "tools.update_mcp_server", fields: changed }, tx);
    // What the switch learned was about the old address.
    if (moved) breaker.forget(serverId);
    return { id: serverId };
  });
}

/** Deletes a server and its cached tools for good. Admin only. */
export async function deleteMcpServer(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  const server = await loadServer(scope, id);
  await getDb().transaction(async (tx) => {
    await lockBot(tx, server.botId);
    const deleted = await tx.delete(tolMcpServers).where(eq(tolMcpServers.id, server.id)).returning({ id: tolMcpServers.id });
    if (deleted.length === 0) return;
    await record(actorOf(scope), mcpSubject(server.id, server.clientId), { action: "tools.delete_mcp_server", fields: [] }, tx);
  });
  breaker.forget(server.id);
}

/**
 * Sets what the admin allows of one cached tool: whether the model may use it, whether it handles personal data (so
 * the contact notice comes first) and which input values the call log keeps. Enabling an unsupported tool is
 * `enabled: unsupported`; `recordFields` must be top-level properties of the tool's schema, without repeats
 * (`recordFields: invalid`); enabling checks the bot's limit of 20 active tools across webhooks and MCP tools
 * (`enabled: too_many_active`) and clears `previous`: the admin approved the text now cached, and the `fingerprint` they
 * send proves it is the text they saw (missing: `fingerprint: required`; not the current one: `enabled: stale`, nothing changes). An unknown tool is
 * NotFoundError. Saving without a change writes nothing. Admin only.
 */
export async function setMcpToolOptions(scope: Scope, serverId: string, remoteName: string, input: McpToolOptions): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(optionsSchema, input);
  const server = await loadServer(scope, serverId);
  await getDb().transaction(async (tx) => {
    await lockBot(tx, server.botId);
    const [current] = await tx.select().from(tolMcpServers).where(eq(tolMcpServers.id, server.id)).for("update");
    const entry = current?.tools.find((tool) => tool.remoteName === remoteName);
    if (!current || !entry) throw new NotFoundError();
    const errors: Record<string, string> = {};
    if (wanted.enabled && !entry.supported) errors.enabled = "unsupported";
    // Turning a tool on approves what is cached: the admin must have seen this very text. Turning it off never needs proof.
    if (wanted.enabled && !entry.enabled && wanted.fingerprint === undefined) errors.fingerprint = "required";
    else if (wanted.enabled && wanted.fingerprint !== undefined && wanted.fingerprint !== entry.fingerprint) errors.enabled = "stale";
    const properties = Object.keys((entry.inputSchema["properties"] as Record<string, unknown> | undefined) ?? {});
    if (new Set(wanted.recordFields).size !== wanted.recordFields.length || wanted.recordFields.some((field) => !properties.includes(field))) {
      errors.recordFields = "invalid";
    }
    if (wanted.enabled && !entry.enabled && !errors.enabled && !errors.fingerprint) {
      if ((await activeCount(tx, current.botId, { mcp: { serverId: current.id, remoteName } })) >= TOOL_LIMITS.maxActive) errors.enabled = "too_many_active";
    }
    if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);

    const changed = (["enabled", "personalData", "recordFields"] as const).filter((field) => !isDeepStrictEqual(wanted[field], entry[field]));
    if (changed.length === 0) return;
    const { previous: _previous, ...rest } = entry;
    // Enabling is the admin approving what is cached: the `previous` text has done its job.
    const { fingerprint: _proof, ...options } = wanted;
    const updated: McpToolEntry = { ...rest, ...options, ...(!wanted.enabled && entry.previous && { previous: entry.previous }) };
    const tools = current.tools.map((tool) => (tool.remoteName === remoteName ? updated : tool));
    await tx.update(tolMcpServers).set({ tools, updatedBy: scope.userId, updatedAt: new Date() }).where(eq(tolMcpServers.id, current.id));
    await record(actorOf(scope), mcpSubject(current.id, current.clientId), { action: "tools.set_mcp_tool_options", fields: changed }, tx);
  });
}

/**
 * The MCP servers of a bot as the Agent tab lists them, oldest first. The counts are made in the database: the cached
 * tools (up to 3.6 MB a server) and the headers are not loaded to be counted.
 */
export async function mcpSummaries(botId: string): Promise<McpServerSummary[]> {
  const tools = tolMcpServers.tools;
  const rows = await getDb()
    .select({
      id: tolMcpServers.id,
      prefix: tolMcpServers.prefix,
      url: tolMcpServers.url,
      enabled: tolMcpServers.enabled,
      toolCount: sql<number>`jsonb_array_length(${tools})::int`,
      enabledCount: sql<number>`(select count(*)::int from jsonb_array_elements(${tools}) as t where t->>'enabled' = 'true')`,
      changedCount: sql<number>`(select count(*)::int from jsonb_array_elements(${tools}) as t where t->'previous' is not null)`,
      protocolVersion: tolMcpServers.protocolVersion,
      serverName: tolMcpServers.serverName,
      lastErrorCode: tolMcpServers.lastErrorCode,
      lastErrorAt: tolMcpServers.lastErrorAt,
      refreshedAt: tolMcpServers.refreshedAt,
      updatedAt: tolMcpServers.updatedAt,
    })
    .from(tolMcpServers)
    .where(eq(tolMcpServers.botId, botId))
    .orderBy(asc(tolMcpServers.createdAt), asc(tolMcpServers.id));
  return rows.map(({ url, ...row }) => ({ kind: "mcp", host: new URL(url).host, ...row }));
}

/**
 * An MCP server for the admin's screen: the URL (the admin wrote it), the headers as a view (a secret is only
 * `configured`), what the last refresh negotiated and every cached tool with its options and, for a changed one, the
 * text it had before (`previous`), and each tool's `fingerprint`, which `setMcpToolOptions` asks back to turn it on. Admin only.
 */
export async function getMcpServer(scope: Scope, id: string): Promise<McpServerConfig> {
  assertAdmin(scope);
  const row = await loadServer(scope, id);
  return {
    id: row.id,
    botId: row.botId,
    prefix: row.prefix,
    url: row.url,
    headers: viewHeaders(row.headers),
    timeoutMs: row.timeoutMs,
    enabled: row.enabled,
    protocolVersion: row.protocolVersion,
    serverName: row.serverName,
    serverVersion: row.serverVersion,
    refreshedAt: row.refreshedAt,
    lastErrorCode: row.lastErrorCode,
    lastErrorAt: row.lastErrorAt,
    tools: row.tools,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}