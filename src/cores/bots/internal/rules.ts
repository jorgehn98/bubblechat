import { z } from "zod";

import { isModelSlug } from "@/cores/models";
import { InvalidInputError } from "@/platform/domain";

export const MAX_NAME_CHARS = 120;
export const MAX_PROMPT_CHARS = 20_000;
// OpenRouter documents at most 3 fallback models per request.
export const MAX_FALLBACK_MODELS = 3;

const nameSchema = z.string().trim().min(1, "required").max(MAX_NAME_CHARS, "too_long");
const promptSchema = z.string().trim().min(1, "required").max(MAX_PROMPT_CHARS, "too_long");
const fallbackSchema = z.string().trim().refine(isModelSlug, "invalid");
// An empty main model is "required" (the first issue of a field is the one reported), anything else that is not an id "invalid".
const modelSchema = z.string().trim().min(1, "required").refine(isModelSlug, "invalid");
const fallbacksSchema = z.array(fallbackSchema).max(MAX_FALLBACK_MODELS, "too_many");

export const createBotSchema = z.strictObject({
  // Not shape-checked here: clients.clientStatus answers a malformed id as an unknown one.
  clientId: z.string().max(128),
  name: nameSchema,
  systemPrompt: promptSchema,
  model: modelSchema,
  fallbackModels: fallbacksSchema.default([]),
  zdr: z.boolean().default(false),
});

/** Absent keys keep the stored value. */
export const agentPatchSchema = z.strictObject({
  systemPrompt: promptSchema.optional(),
  model: modelSchema.optional(),
  fallbackModels: fallbacksSchema.optional(),
  zdr: z.boolean().optional(),
});

export type CreateBotInput = z.input<typeof createBotSchema>;
export type AgentConfigPatch = z.input<typeof agentPatchSchema>;

/** The rules that relate the model to its fallbacks, checked on the final values of a create or an update. */
export function checkFallbacks(model: string, fallbackModels: readonly string[]): void {
  if (new Set(fallbackModels).size !== fallbackModels.length) throw new InvalidInputError({ fallbackModels: "duplicate" });
  if (fallbackModels.includes(model)) throw new InvalidInputError({ fallbackModels: "same_as_model" });
}
