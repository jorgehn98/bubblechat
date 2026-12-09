import { and, eq } from "drizzle-orm";

import type { Executor } from "@/platform/db";

import type { McpToolEntry } from "./contract";
import { RESERVED_NAMES } from "./limits";
import { tolHttpTools, tolMcpServers } from "../schema";

/** The names an MCP tool of a bot may not take: the built-ins' and the bot's webhooks'. */
export async function takenNames(tx: Executor, botId: string): Promise<Set<string>> {
  const webhooks = await tx.select({ name: tolHttpTools.name }).from(tolHttpTools).where(eq(tolHttpTools.botId, botId));
  return new Set([...RESERVED_NAMES, ...webhooks.map((row) => row.name)]);
}

/** The names the model sees from the bot's MCP servers: what a webhook may not take. */
export async function mcpNames(tx: Executor, botId: string): Promise<Set<string>> {
  const servers = await tx.select({ tools: tolMcpServers.tools }).from(tolMcpServers).where(eq(tolMcpServers.botId, botId));
  return new Set(servers.flatMap((server) => server.tools.filter((tool) => tool.supported).map((tool) => tool.exposedName)));
}

/**
 * The bot's enabled tools of every kind: webhooks and MCP tools, whatever their server's switch says (so turning a
 * server on never takes the bot over the limit). `except` leaves one out: the tool being saved does not count against itself.
 */
export async function activeCount(
  tx: Executor,
  botId: string,
  except: { httpId?: string; mcp?: { serverId: string; remoteName: string } } = {},
): Promise<number> {
  const webhooks = await tx
    .select({ id: tolHttpTools.id })
    .from(tolHttpTools)
    .where(and(eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true)));
  const servers = await tx.select({ id: tolMcpServers.id, tools: tolMcpServers.tools }).from(tolMcpServers).where(eq(tolMcpServers.botId, botId));
  const isExcepted = (serverId: string, tool: McpToolEntry) => except.mcp?.serverId === serverId && except.mcp.remoteName === tool.remoteName;
  const mcp = servers.reduce((sum, server) => sum + server.tools.filter((tool) => tool.enabled && !isExcepted(server.id, tool)).length, 0);
  return webhooks.filter((row) => row.id !== except.httpId).length + mcp;
}