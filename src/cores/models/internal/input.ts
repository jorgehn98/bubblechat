import { z } from "zod";

import { idSchema } from "@/platform/events/codes";

import { PURPOSES } from "../schema";

/**
 * OpenRouter model ids: `author/slug`, with an optional `~` alias prefix
 * (`~anthropic/claude-sonnet-latest`) and `:variant` suffixes (`:free`, `:nitro`).
 */
export const modelSlugSchema = z
  .string()
  .regex(/^~?[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,127}(?::[a-z0-9-]{1,32}){0,3}$/, "must be an OpenRouter model id");

export const isModelSlug = (value: unknown): value is string => modelSlugSchema.safeParse(value).success;

// OpenRouter documents at most 3 fallback models; longer lists are rejected with a 400.
export const MAX_FALLBACKS = 3;

// Hard ceilings as defense in depth; the agent core sets the real, tighter turn limits.
export const MAX_INSTRUCTIONS_CHARS = 100_000;
export const MAX_MESSAGES = 500;
export const MAX_MESSAGE_CHARS = 100_000;
export const MAX_OUTPUT_TOKENS = 200_000;

export const chatInputSchema = z.strictObject({
  clientId: idSchema,
  botId: idSchema,
  conversationId: idSchema.optional(),
  purpose: z.enum(PURPOSES),
  model: z.strictObject({
    primary: modelSlugSchema,
    fallbacks: z.array(modelSlugSchema).max(MAX_FALLBACKS).optional(),
  }),
  privacy: z
    .strictObject({
      dataCollection: z.enum(["deny", "allow"]).optional(),
      zdr: z.boolean().optional(),
    })
    .optional(),
  instructions: z.string().max(MAX_INSTRUCTIONS_CHARS),
  messages: z
    .array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_MESSAGES),
  maxOutputTokens: z.int().positive().max(MAX_OUTPUT_TOKENS).optional(),
  abortSignal: z.instanceof(AbortSignal).optional(),
});

export type ChatInput = z.input<typeof chatInputSchema>;