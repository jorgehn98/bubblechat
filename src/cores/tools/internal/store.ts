import { sql } from "drizzle-orm";

import { ownerOf } from "@/cores/bots";
import { safeErrorCode, type Executor } from "@/platform/db";
import { isUuid, NotFoundError, type Scope } from "@/platform/domain";

import type { ContextFields, ToolCallContext } from "./contract";

/** The owner of a bot the scope may see; a bot it cannot see is the same NotFoundError as one that does not exist. */
export async function visibleBot(scope: Scope, botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) throw new NotFoundError();
  return owner;
}

/**
 * Commands on one bot's tools run one at a time (TOL-D2), held to the end of the transaction, so the name and
 * active-limit checks cannot race. The lock is on the bot, not on the table: the MCP servers take the same one.
 */
export async function lockBot(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tools:${botId}`}, 0))`);
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/** The values a tool's context fields take: the call's own, or placeholders for the editor's test call, which is a test too (TOL-D5). */
export function contextValues(
  fields: ContextFields,
  botId: string,
  context: Pick<ToolCallContext, "conversationId" | "appearanceId" | "language" | "test"> | "test",
): Record<string, string | boolean> {
  const real = context === "test" ? { conversationId: NIL_UUID, appearanceId: NIL_UUID, language: "en", test: true } : context;
  const sources = { conversation_id: real.conversationId, language: real.language, bot_id: botId, appearance_id: real.appearanceId, test: real.test === true };
  return Object.fromEntries(Object.entries(fields).map(([key, source]) => [key, sources[source]]));
}

/** The ids a log line names: a uuid, or `-` for anything else (a caller's text never reaches a log). */
export const logIds = (toolId: string, botId: string) => `tool=${isUuid(toolId) ? toolId : "-"} bot=${isUuid(botId) ? botId : "-"}`;

/** The same for an MCP server's log lines. */
export const logServerIds = (serverId: string, botId: string) => `server=${isUuid(serverId) ? serverId : "-"} bot=${isUuid(botId) ? botId : "-"}`;

/** Failing to write an event or a status must never change what a call answers: the code is logged and the call goes on. */
export async function quietly(run: () => Promise<unknown>, what: string, ids: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(`Could not ${what} (${ids}): ${safeErrorCode(error)}`);
  }
}

/** What identifies a call to a tool: short and printable, so it can sit in a header, a query and a log. */
const CONTEXT_ID = /^[\x21-\x7e]{1,128}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

export const validContext = (context: ToolCallContext) =>
  typeof context === "object" &&
  context !== null &&
  [context.conversationId, context.turnId, context.toolCallId, context.appearanceId].every((id) => typeof id === "string" && CONTEXT_ID.test(id)) &&
  typeof context.language === "string" &&
  context.language.length <= 35 &&
  LANGUAGE.test(context.language) &&
  (context.test === undefined || typeof context.test === "boolean");
