/**
 * Chat models the panel offers in its model select. The server accepts any valid
 * OpenRouter id (isModelSlug), so the list only saves typing; checked against
 * OpenRouter's public model list on 2026-12-09.
 */
export const suggestedModels = [
  "anthropic/claude-sonnet-5.5",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-5.6-terra",
  "google/gemini-3.8-flash",
  "deepseek/deepseek-v4.1-flash-1017",
  "qwen/qwen4-35b-a3b",
  "meta/muse-ember-1.1:free",
] as const;
