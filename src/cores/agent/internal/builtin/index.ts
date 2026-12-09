import { agentStatus } from "@/cores/catalogue";
import { formFields } from "@/cores/leads";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import { catalogueTools } from "./catalogue";
import { contactTools } from "./contact";
import { toolRules } from "./prompt";
import type { BuiltinTurn, TurnTools } from "./types";

export type { BuiltinTurn, TurnTools } from "./types";

/**
 * The built-in tools this turn offers, each only if the core that owns it says the bot uses it: the
 * catalogue when it is on for the agent and has rows, the contact tools when the form is on. The reads run
 * together; a tool that is not active never reaches the model, and with none the turn is a plain one. A read
 * (or a stored form or catalogue that cannot be turned into a tool) that fails leaves that tool out of the turn
 * with an event, so a plain chat still answers.
 * `search_knowledge` plugs in here, from `knowledge.agentStatus` and `knowledge.search`, with its own rule in `prompt.ts`.
 */
export async function activeTools(turn: BuiltinTurn): Promise<TurnTools> {
  const [catalogue, contact] = await Promise.all([
    inactiveOnFailure(turn, "catalogue", async () => {
      const status = await agentStatus(turn.botId);
      return status !== null && status.enabled && status.rowCount > 0 ? catalogueTools(turn, status.columns) : null;
    }),
    inactiveOnFailure(turn, "contact", async () => {
      const form = await formFields(turn.botId);
      return form === null ? null : contactTools(turn, form);
    }),
  ]);
  const tools: AgentTool[] = [...(catalogue ?? []), ...(contact?.tools ?? [])];
  return {
    tools,
    rules: toolRules({ catalogue: catalogue !== null, contact: contact !== null }),
    ...(contact === null ? {} : { appendedNotice: contact.appendedNotice }),
  };
}

async function inactiveOnFailure<T>(turn: BuiltinTurn, tool: string, build: () => Promise<T | null>): Promise<T | null> {
  try {
    return await build();
  } catch (error) {
    const errorCode = safeErrorCode(error);
    console.error(`Tool ${tool} of conversation ${turn.conversationId} left out of the turn: ${errorCode}`);
    await record({
      level: "warn",
      code: "agent.tool_status_failed",
      clientId: turn.clientId,
      subjectType: "conversation",
      subjectId: turn.conversationId,
      data: { tool, errorCode },
    }).catch(() => {});
    return null;
  }
}
