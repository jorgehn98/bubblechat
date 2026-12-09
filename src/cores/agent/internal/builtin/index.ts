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
 * turn; if that read fails the notice counts as not shown). The reads run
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
      // Read once per turn: it decides which contact tools are offered and which rule the prompt gets. Both reads
      // start together; with no form the notice read is discarded whole, failure included.
      const [form, notice] = await Promise.all([formFields(turn.botId), noticeRead(turn)]);
      if (form === null) return null;
      if (notice.failure !== undefined) await recordToolFailure(turn, "contact", notice.failure, "read as not shown");
      return { ...contactTools(turn, form, notice.shown), shownBefore: notice.shown };
    }),
  ]);
  const tools: AgentTool[] = [...(knowledge ?? []), ...(catalogue ?? []), ...(contact?.tools ?? [])];
  return {
    tools,
    rules: toolRules({ knowledge: knowledge !== null, catalogue: catalogue !== null, contact: contact !== null, contactNoticeShown: contact?.shownBefore === true }),
    ...(contact === null ? {} : { appendedNotice: contact.appendedNotice }),
  };
}

/**
 * Whether the contact notice was shown in an earlier turn. A read that fails reads as "not shown": the turn still
 * offers `begin_contact`, and `save_contact` saves nothing and shows the notice again, the safe side of AGT-D13.
 * The failure is returned, not recorded: it only matters if the bot has a contact form.
 */
async function noticeRead(turn: BuiltinTurn): Promise<{ shown: boolean; failure?: unknown }> {
  try {
    return { shown: (await contactNoticeShown(turn.conversationId)) !== null };
  } catch (failure) {
    return { shown: false, failure };
  }
}

async function inactiveOnFailure<T>(turn: BuiltinTurn, tool: string, build: () => Promise<T | null>): Promise<T | null> {
  try {
    return await build();
  } catch (error) {
    await recordToolFailure(turn, tool, error, "left out of the turn");
    return null;
  }
}

async function recordToolFailure(turn: BuiltinTurn, tool: string, error: unknown, outcome: string): Promise<void> {
  const errorCode = safeErrorCode(error);
  console.error(`Tool ${tool} of conversation ${turn.conversationId} ${outcome}: ${errorCode}`);
  await record({
    level: "warn",
    code: "agent.tool_status_failed",
    clientId: turn.clientId,
    subjectType: "conversation",
    subjectId: turn.conversationId,
    data: { tool, errorCode },
  }).catch(() => {});
}
