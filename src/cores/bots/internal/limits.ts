/**
 * The optional limits of a bot's agent (BOT-D12): all off unless the admin sets them, and each with the range it
 * may take. Kept free of imports because the schema reads them to write its CHECKs.
 */
export const BOT_LIMITS = {
  /** The system prompt, in characters (UTF-16 units): its `models` ceiling for the instructions is above it. */
  promptChars: 200_000,
  /** Sent to the model as the most tokens one answer may have, reasoning included. */
  maxOutputTokens: { min: 100, max: 200_000 },
  /** The model call is aborted after this long. */
  turnTimeoutSeconds: { min: 5, max: 3600 },
  /** A call to one of the bot's webhooks or MCP tools is aborted after this long. */
  toolTimeoutSeconds: { min: 1, max: 600 },
  /** The most requests to the model in one turn: the last one cannot call tools, so with tools it needs two. */
  maxSteps: { min: 2, max: 100 },
  /** The most tool calls in one turn. */
  maxToolCalls: { min: 1, max: 100 },
  /** Only the newest messages of the conversation go to the model; without it, all of them do. */
  historyMessages: { min: 1, max: 1000 },
  /** Calls at once to each of the bot's MCP servers; the ones over it are `unavailable` (TOL-D19). */
  mcpConcurrentCalls: { min: 1, max: 100 },
  /** The hosts whose pictures the widget loads (BOT-D15): they go in the prompt and in the widget's configuration. */
  imageHosts: 32,
} as const;

/** What OpenRouter takes as `reasoning.effort`; `models` owns the list and a test keeps both the same. */
export const REASONING_EFFORT_SQL = "'max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none'";
