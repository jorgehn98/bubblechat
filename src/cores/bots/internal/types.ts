import type { ReasoningEffort } from "@/cores/models";

/** The agent's configuration: admin only, and loaded only for the admin. */
export interface AgentSettings {
  systemPrompt: string;
  model: string;
  fallbackModels: string[];
  zdr: boolean;
  /** Null in each of these is "not set": nothing is sent to the model and nothing is applied (BOT-D12). */
  reasoningEffort: ReasoningEffort | null;
  maxOutputTokens: number | null;
  turnTimeoutSeconds: number | null;
  toolTimeoutSeconds: number | null;
  maxSteps: number | null;
  maxToolCalls: number | null;
  /** Only this many of the newest messages of the conversation go to the model; null sends them all (AGT-D4). */
  historyMessages: number | null;
  /** Most calls at once to each of the bot's MCP servers; null puts no limit (TOL-D19). */
  mcpConcurrentCalls: number | null;
  /** The OpenRouter provider slug the bot pins for its models; null lets OpenRouter choose (BOT-D13). */
  provider: string | null;
  /** With a provider: only that one, rather than that one first. Always false without one. */
  providerOnly: boolean;
  /** The only hosts whose pictures the widget loads in an answer; empty shows none (BOT-D15). */
  imageHosts: string[];
}
