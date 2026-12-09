import { agentStatus } from "@/cores/catalogue";
import { agentStatus as knowledgeStatus } from "@/cores/knowledge";
import { contactNoticeShown } from "@/cores/conversations";
import { formFields } from "@/cores/leads";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import { catalogueTools } from "./catalogue";
import { contactTools } from "./contact";
import { knowledgeTools } from "./knowledge";
import { toolRules } from "./prompt";
import type { BuiltinTurn, TurnTools } from "./types";

export type { BuiltinTurn, TurnTools } from "./types";

/**
 * The built-in tools this turn offers, each only if the core that owns it says the bot uses it: the
 * knowledge when it is on for the agent and has a ready document, the catalogue when it is on for the agent and
 * has rows, the contact tools when the form is on (without `begin_contact` once its notice was shown in an earlier
 * turn). The reads run
 * together; a tool that is not active never reaches the model, and with none the turn is a plain one. A read
 * (or a stored form or catalogue that cannot be turned into a tool) that fails leaves that tool out of the turn
 * with an event, so a plain chat still answers.
 */
export async function activeTools(turn: BuiltinTurn): Promise<TurnTools> {
  const [knowledge, catalogue, contact] = await Promise.all([
    inactiveOnFailure(turn, "knowledge", async () => ((await knowledgeStatus(turn.botId)).inUse ? knowledgeTools(turn) : null)),
    inactiveOnFailure(turn, "catalogue", async () => {
      const status = await agentStatus(turn.botId);
      return status !== null && status.enabled && status.rowCount > 0 ? catalogueTools(turn, status.columns, status.language) : null;
    }),
    inactiveOnFailure(turn, "contact", async () => {
      const form = await formFields(turn.botId);
      if (form === null) return null;
      // Read once per turn: it decides which contact tools are offered and which rule the prompt gets.
      const shownBefore = (await contactNoticeShown(turn.conversationId)) !== null;
      return { ...contactTools(turn, form, shownBefore), shownBefore };
    }),
  ]);
  const tools: AgentTool[] = [...(knowledge ?? []), ...(catalogue ?? []), ...(contact?.tools ?? [])];
  return {
    tools,
    rules: toolRules({ knowledge: knowledge !== null, catalogue: catalogue !== null, contact: contact !== null, contactNoticeShown: contact?.shownBefore === true }),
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
