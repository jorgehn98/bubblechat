import { botBots } from "../schema";

/** The 15 agent configuration columns of bot_bots, shared by bots.ts and the version channels. */
export const agentColumns = {
  systemPrompt: botBots.systemPrompt,
  model: botBots.model,
  fallbackModels: botBots.fallbackModels,
  zdr: botBots.zdr,
  reasoningEffort: botBots.reasoningEffort,
  maxOutputTokens: botBots.maxOutputTokens,
  turnTimeoutSeconds: botBots.turnTimeoutSeconds,
  toolTimeoutSeconds: botBots.toolTimeoutSeconds,
  maxSteps: botBots.maxSteps,
  maxToolCalls: botBots.maxToolCalls,
  historyMessages: botBots.historyMessages,
  mcpConcurrentCalls: botBots.mcpConcurrentCalls,
  provider: botBots.provider,
  providerOnly: botBots.providerOnly,
  imageHosts: botBots.imageHosts,
};
