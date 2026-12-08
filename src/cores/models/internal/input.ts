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

// OpenRouter documents at most 3 fallback models; longer lists are rejected with a 400.
export const MAX_FALLBACKS = 3;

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
  instructions: z.string(),
  messages: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string() })).min(1),
  maxOutputTokens: z.int().positive().optional(),
  abortSignal: z.instanceof(AbortSignal).optional(),
});

export type ChatInput = z.input<typeof chatInputSchema>;