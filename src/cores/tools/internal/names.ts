import { eq } from "drizzle-orm";

import type { Executor } from "@/platform/db";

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
