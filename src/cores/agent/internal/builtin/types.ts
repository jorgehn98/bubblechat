import type { AgentTool } from "../tools";
import type { NoticeGate } from "./notice";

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
  /** The bot's language that fits the visitor's (`appearances.brandFor`): one of the bot's active languages. */
  language: string;
  /** A test conversation of the panel (CNV-D18): a contact it saves is marked as a test (LED-D22). */
  test?: boolean;
}

/** The tools a turn offers and the paragraphs of rules the prompt adds for exactly those tools. */
export interface TurnTools {
  tools: readonly AgentTool[];
  rules: readonly string[];
  /**
   * The contact notice of the turn, present when a tool needs it (save_contact, an external tool with personal data).
   * agent marks the conversation as having shown it only once the stored answer holds notice.appended() (AGT-D13).
   */
  notice?: NoticeGate;
  /**
   * Present when the contact tools are offered: whether a capture of the turn created the conversation's lead (AGT-D20).
   * Read once the model's call is over; a capture that outlived the bot's tool timeout counts only if it ended by then.
   */
  contactCreated?: () => boolean;
}
