import { asc, eq } from "drizzle-orm";

import { record as recordEvent } from "@/platform/events";
import { record as recordAudit } from "@/platform/audit";
import { getDb, safeErrorCode } from "@/platform/db";
import { actorOf, assertAdmin, type Scope } from "@/platform/domain";
import type { JobOptions } from "@/platform/jobs";

import { LIST_RESPONSE_BYTES, classifyMcpError, withMcpClient } from "./internal/mcp-client";
import { mergeTools, printable, readTool, usableRemoteName, type RemoteTool } from "./internal/mcp-cache";
import { TOOL_LIMITS } from "./internal/limits";
import { takenNames } from "./internal/names";
import { logServerIds, lockBot, quietly } from "./internal/store";
import { loadServer, mcpSubject, type McpServerRow } from "./mcp-servers";
import { tolMcpServers } from "./schema";

export type RefreshMcpResult =
  | {
      ok: true;
      protocolVersion: string;
      serverName: string | null;
      serverVersion: string | null;
      /** Remote names, for the screen only. */
      added: string[];
      changed: string[];
      removed: string[];
    }
  | { ok: false; code: string };

export const refreshMcpJob = {
  name: "tools.refresh-mcp",
  // Daily at 04:00 UTC. No retries: the next day takes up what is left.
  options: { cron: "0 4 * * *", retryLimit: 0, expireInSeconds: 3600 },
} as const satisfies { name: string; options: JobOptions };

/** A refresh that failed for a reason of its own, not the server's or the network's. */
class RefreshFailure extends Error {
  constructor(readonly code: "too_many_tools" | "listing_too_large") {
    super(code);
  }
}

// A server that keeps answering empty pages with a next cursor is not listing anything.
const MAX_PAGES = 20;

/** The most a whole refresh may take: the connection and every page. */
const overallMs = (timeoutMs: number) => Math.min(timeoutMs * 3, 60_000);

interface Listing {
  protocolVersion: string;
  serverName: string | null;
  serverVersion: string | null;
  tools: RemoteTool[];
}

/** Asks the server for its tools, page after page, within the limits of the listing. Never inside a transaction. */
async function fetchListing(server: McpServerRow): Promise<Listing> {
  const signal = AbortSignal.timeout(overallMs(server.timeoutMs));
  return withMcpClient(server, { maxResponseBytes: LIST_RESPONSE_BYTES, signal }, async (client) => {
    const tools: RemoteTool[] = [];
    let bytes = 0;
    let cursor: string | undefined;
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) throw new RefreshFailure("listing_too_large");
      const result = await client.listTools({ ...(cursor && { params: { cursor } }), options: { signal, timeout: server.timeoutMs } });
      bytes += Buffer.byteLength(JSON.stringify(result.tools));
      if (bytes > TOOL_LIMITS.maxListingBytes) throw new RefreshFailure("listing_too_large");
      for (const tool of result.tools) {
        tools.push({
          name: tool.name,
          ...(tool.title !== undefined && { title: tool.title }),
          ...(tool.description !== undefined && { description: tool.description }),
          inputSchema: tool.inputSchema as Record<string, unknown>,
        });
      }
      if (tools.length > TOOL_LIMITS.maxMcpTools) throw new RefreshFailure("too_many_tools");
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return {
      protocolVersion: client.initializeResult.protocolVersion,
      serverName: printable(client.serverInfo.name),
      serverVersion: printable(client.serverInfo.version),
      tools,
    };
  });
}

/** A failed refresh keeps the cache, remembers the code and records the event. Never throws. */
async function failed(server: McpServerRow, code: string): Promise<RefreshMcpResult> {
  const ids = logServerIds(server.id, server.botId);
  await quietly(
    () => getDb().update(tolMcpServers).set({ lastErrorCode: code, lastErrorAt: new Date() }).where(eq(tolMcpServers.id, server.id)),
    "set the last error of an MCP server",
    ids,
  );
  await quietly(
    () =>
      recordEvent({
        level: "warn",
        code: "tools.mcp_refresh_failed",
        clientId: server.clientId,
        subjectType: "mcp_server",
        subjectId: server.id,
        data: { botId: server.botId, code },
      }),
    "record tools.mcp_refresh_failed",
    ids,
  );
  return { ok: false, code };
}

/**
 * Lists the server's tools and merges them into the cache (TOL-D13). The network call happens first and outside any
 * transaction; the merge re-reads the row under the bot's lock, so what the admin set meanwhile is kept and a server
 * whose URL changed meanwhile is not merged with the listing of the old one (`server_changed`).
 */
export async function refresh(server: McpServerRow): Promise<RefreshMcpResult> {
  let listing: Listing;
  try {
    listing = await fetchListing(server);
  } catch (error) {
    return failed(server, error instanceof RefreshFailure ? error.code : classifyMcpError(error));
  }
  const reads = new Map<string, ReturnType<typeof readTool>>();
  for (const tool of listing.tools) if (usableRemoteName(tool.name) && !reads.has(tool.name)) reads.set(tool.name, readTool(tool));

  try {
    return await getDb().transaction(async (tx): Promise<RefreshMcpResult> => {
      await lockBot(tx, server.botId);
      const [current] = await tx.select().from(tolMcpServers).where(eq(tolMcpServers.id, server.id)).for("update");
      if (!current) return { ok: false, code: "not_found" };
      if (current.url !== server.url) return { ok: false, code: "server_changed" };
      const merged = mergeTools(current.tools, [...reads.values()], current.prefix, await takenNames(tx, current.botId));
      await tx
        .update(tolMcpServers)
        .set({
          tools: merged.tools,
          protocolVersion: listing.protocolVersion,
          serverName: listing.serverName,
          serverVersion: listing.serverVersion,
          refreshedAt: new Date(),
          lastErrorCode: null,
          lastErrorAt: null,
        })
        .where(eq(tolMcpServers.id, current.id));
      const event = { level: "warn", clientId: current.clientId, subjectType: "mcp_server", subjectId: current.id } as const;
      // Counts only: a name comes from a third party.
      if (merged.disabled > 0) await recordEvent({ ...event, code: "tools.mcp_tool_changed", data: { botId: current.botId, count: merged.disabled } }, tx);
      if (merged.removed.length > 0) await recordEvent({ ...event, code: "tools.mcp_tool_removed", data: { botId: current.botId, count: merged.removed.length } }, tx);
      return {
        ok: true,
        protocolVersion: listing.protocolVersion,
        serverName: listing.serverName,
        serverVersion: listing.serverVersion,
        added: merged.added,
        changed: merged.changed,
        removed: merged.removed,
      };
    });
  } catch (error) {
    // The listing was fine; saving it was not. The previous cache stays.
    console.error(`Could not save the tools of an MCP server (${logServerIds(server.id, server.botId)}): ${safeErrorCode(error)}`);
    return failed(server, "internal");
  }
}

/**
 * Connects to the server, lists its tools and merges them into the cache: new ones arrive off, a changed enabled one
 * is disabled, a vanished one is dropped. A refresh that fails keeps the cache, saves its code and records
 * `tools.mcp_refresh_failed`. The answer carries the remote names that were added, changed or removed, for the
 * screen only. Audited without fields. Admin only.
 */
export async function refreshMcpServer(scope: Scope, id: string): Promise<RefreshMcpResult> {
  assertAdmin(scope);
  const server = await loadServer(scope, id);
  const result = await refresh(server);
  await recordAudit(actorOf(scope), mcpSubject(server.id, server.clientId), { action: "tools.refresh_mcp_server", fields: [] });
  return result;
}

/** The job `tools.refresh-mcp`: refreshes every enabled server, one after the other; a failure never stops the rest. */
export async function refreshMcpServers(): Promise<{ servers: number; failed: number }> {
  const servers = await getDb().select().from(tolMcpServers).where(eq(tolMcpServers.enabled, true)).orderBy(asc(tolMcpServers.createdAt), asc(tolMcpServers.id));
  let failures = 0;
  for (const server of servers) {
    try {
      const result = await refresh(server);
      if (!result.ok) failures++;
    } catch (error) {
      failures++;
      console.error(`Refreshing an MCP server failed (${logServerIds(server.id, server.botId)}): ${safeErrorCode(error)}`);
    }
  }
  return { servers: servers.length, failed: failures };
}