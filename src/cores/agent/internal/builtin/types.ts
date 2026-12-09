import type { AgentTool } from "../tools";

/**
 * What a turn of a bound session knows, and what the built-in tools close over. Every id comes from the
 * authenticated session and the language from `appearances.brandFor`, never from what the model writes
 * (LED-D16).
 */
export interface BuiltinTurn {
  conversationId: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  /** The appearance's language closest to the visitor's: `es` or `en`. */
  language: string;
}

/** The tools a turn offers and the paragraphs of rules the prompt adds for exactly those tools. */
export interface TurnTools {
  tools: readonly AgentTool[];
  rules: readonly string[];
  /**
   * The exact contact notice a tool of this turn added to the answer, if one did. `agent` marks the conversation
   * as having shown it only once the stored answer holds that text (AGT-D13).
   */
  appendedNotice?: () => string | undefined;
}
