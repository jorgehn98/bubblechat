import { sql } from "drizzle-orm";

import { ownerOf } from "@/cores/bots";
import { safeErrorCode, type Executor } from "@/platform/db";
import { NotFoundError, type Scope } from "@/platform/domain";

import type { ContextFields, ToolCallContext } from "./contract";

/** The owner of a bot the scope may see; a bot it cannot see is the same NotFoundError as one that does not exist. */
export async function visibleBot(scope: Scope, botId: string): Promise<{ clientId: string }> {
  const owner = await ownerOf(botId);
  if (!owner || (scope.kind === "client" && scope.clientId !== owner.clientId)) throw new NotFoundError();
  return owner;
}

/**
 * Commands on one bot's tools run one at a time (TOL-D2), held to the end of the transaction, so the name and
 * active-limit checks cannot race. The lock is on the bot, not on the table: stage 3's MCP servers take the same one.
 */
export async function lockBot(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tools:${botId}`}, 0))`);
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/** The values a tool's context fields take: the call's own, or placeholders for a test (TOL-D5). */
export function contextValues(fields: ContextFields, botId: string, context: Pick<ToolCallContext, "conversationId" | "appearanceId" | "language"> | "test"): Record<string, string> {
  const real = context === "test" ? { conversationId: NIL_UUID, appearanceId: NIL_UUID, language: "en" } : context;
  const sources = { conversation_id: real.conversationId, language: real.language, bot_id: botId, appearance_id: real.appearanceId };
  return Object.fromEntries(Object.entries(fields).map(([key, source]) => [key, sources[source]]));
}

/** Failing to write an event or a status must never change what a call answers: the code is logged and the call goes on. */
export async function quietly(run: () => Promise<unknown>, what: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(`Could not ${what}: ${safeErrorCode(error)}`);
  }
}
