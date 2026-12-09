import { agentStatus } from "@/cores/catalogue";
import { formFields } from "@/cores/leads";

import type { AgentTool } from "../tools";
import { catalogueTools } from "./catalogue";
import { contactTools } from "./contact";
import { toolRules } from "./prompt";
import type { BuiltinTurn, TurnTools } from "./types";

export type { BuiltinTurn, TurnTools } from "./types";

/**
 * The built-in tools this turn offers, each only if the core that owns it says the bot uses it: the
 * catalogue when it is on for the agent and has rows, the contact tools when the form is on. The reads run
 * together; a tool that is not active never reaches the model, and with none the turn is a plain one.
 * `search_knowledge` plugs in here, from `knowledge.agentStatus` and `knowledge.search`, with its own rule in `prompt.ts`.
 */
export async function activeTools(turn: BuiltinTurn): Promise<TurnTools> {
  const [catalogue, form] = await Promise.all([agentStatus(turn.botId), formFields(turn.botId)]);
  const useCatalogue = catalogue !== null && catalogue.enabled && catalogue.rowCount > 0;
  const tools: AgentTool[] = [
    ...(useCatalogue ? catalogueTools(turn, catalogue.columns) : []),
    ...(form !== null ? contactTools(turn, form) : []),
  ];
  return { tools, rules: toolRules({ catalogue: useCatalogue, contact: form !== null }) };
}
