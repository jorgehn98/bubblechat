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

/**
 * OpenRouter provider slugs as its model pages and `/endpoints` give them: `deepinfra`, or a provider with its endpoint
 * variant, `deepinfra/fp4` or `google-vertex/us-east5` (https://openrouter.ai/docs/guides/routing/provider-selection.md).
 */
export const providerSlugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}(?:\/[a-z0-9][a-z0-9._-]{0,63})?$/, "must be an OpenRouter provider slug");

export const isProviderSlug = (value: unknown): value is string => providerSlugSchema.safeParse(value).success;

/**
 * A provider slug as an admin types it in the panel: trimmed and lowercased, then checked (`invalid` otherwise). The one
 * schema of every model setting that pins a provider: a bot's chat (BOT-D13), its embeddings and reranker (KNO-D6, KNO-D14)
 * and the instance's analytics (ANA-D8).
 */
export const providerSlugField = z.string().trim().toLowerCase().refine(isProviderSlug, "invalid");

/**
 * The provider a caller pins for a request (MDL-D27): preferred (`provider.order`, others still allowed) or the only one
 * allowed (`provider.only`). One per request. Absent, nothing is sent and OpenRouter chooses. The same for chat, structured
 * output, embeddings and rerank.
 */
export const providerChoiceSchema = z.strictObject({ slug: providerSlugSchema, only: z.boolean() });
export type ProviderChoice = z.infer<typeof providerChoiceSchema>;

// OpenRouter documents at most 3 fallback models; longer lists are rejected with a 400.
export const MAX_FALLBACKS = 3;

// Ceilings as defense in depth. The instructions hold a bot's system prompt, which has up to 200,000 characters (BOT-D12),
// and the rules a turn adds. What the model reads of a conversation has no ceiling here: it is the whole conversation, and
// what does not fit the model is for OpenRouter to compress (AGT-D4).
export const MAX_INSTRUCTIONS_CHARS = 250_000;
export const MAX_OUTPUT_TOKENS = 200_000;

// What a tool name and description may be; the model sees both. The list has no ceiling here: the provider decides how many tools it takes.
export const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
export const MAX_TOOL_DESCRIPTION_CHARS = 2000;
// A ceiling, not a limit: the agent sends a step cap only when the bot sets one.
export const MAX_STEPS = 100;

export interface ToolContext {
  abortSignal: AbortSignal;
  /** The `turn_id` of the call in mdl_calls, to attribute the tool call to its turn. */
  turnId: string;
  toolCallId: string;
}

export interface ToolOutcome {
  /** What the model reads as the tool result; it must serialize to JSON. */
  output: unknown;
  /** Text added to the visitor's answer after the step that called the tool. */
  appendText?: string;
}

/**
 * A JSON Schema passed to the model as is (only an empty `properties` is added when the root has none), with no
 * validation in this process: the tool's own server validates (MCP). It is never converted to Zod, which would run
 * a third party's `pattern` regular expressions here.
 */
export interface JsonSchemaInput {
  jsonSchema: Record<string, unknown>;
}

export interface ToolSpec<S extends z.ZodType | JsonSchemaInput = z.ZodType | JsonSchemaInput> {
  name: string;
  description: string;
  inputSchema: S;
  /** `input` is what the schema parsed (Zod), or what the model sent, unchecked (JSON Schema). */
  execute(input: S extends z.ZodType ? z.output<S> : unknown, context: ToolContext): Promise<ToolOutcome>;
}

/** A plain object whose root is an object schema: what the model APIs require of a tool's parameters. */
const isJsonSchemaInput = (value: unknown): value is JsonSchemaInput => {
  if (typeof value !== "object" || value === null || !("jsonSchema" in value)) return false;
  const { jsonSchema } = value;
  return typeof jsonSchema === "object" && jsonSchema !== null && !Array.isArray(jsonSchema) && (jsonSchema as { type?: unknown }).type === "object";
};

function isToolSpec(value: unknown): value is ToolSpec {
  if (typeof value !== "object" || value === null) return false;
  const { name, description, inputSchema, execute } = value as Partial<ToolSpec>;
  return (
    typeof name === "string" &&
    TOOL_NAME.test(name) &&
    typeof description === "string" &&
    description.length >= 1 &&
    description.length <= MAX_TOOL_DESCRIPTION_CHARS &&
    (inputSchema instanceof z.ZodType || isJsonSchemaInput(inputSchema)) &&
    typeof execute === "function"
  );
}

const toolSpecSchema = z.custom<ToolSpec>(
  isToolSpec,
  "must be a tool with a valid name, a description of 1 to 2000 characters, a Zod or JSON Schema input and execute",
);

/**
 * What OpenRouter takes as `reasoning.effort` (https://openrouter.ai/docs/use-cases/reasoning-tokens). Which of them a model
 * accepts varies and there is no model catalogue here (MDL-D16), so the value goes as chosen and a refusal is the provider's.
 */
export const REASONING_EFFORTS = ["max", "xhigh", "high", "medium", "low", "minimal", "none"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const privacySchema = z.strictObject({
  dataCollection: z.enum(["deny", "allow"]).optional(),
  zdr: z.boolean().optional(),
});

export const chatInputSchema = z
  .strictObject({
    clientId: idSchema,
    botId: idSchema,
    conversationId: idSchema.optional(),
    appearanceId: idSchema.optional(),
    purpose: z.enum(PURPOSES),
    model: z.strictObject({
      primary: modelSlugSchema,
      fallbacks: z.array(modelSlugSchema).max(MAX_FALLBACKS).optional(),
      /** The provider the bot pins (MDL-D27). One for the whole request, so it applies to the fallbacks too. */
      provider: providerChoiceSchema.optional(),
    }),
    privacy: privacySchema.optional(),
    instructions: z.string().max(MAX_INSTRUCTIONS_CHARS),
    messages: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string() })).min(1),
    /** Sent as `max_tokens` only when given: absent, the only limit is the model's own. */
    maxOutputTokens: z.int().positive().max(MAX_OUTPUT_TOKENS).optional(),
    /** Sent as `reasoning.effort`; absent, no `reasoning` goes and the model decides. */
    reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
    tools: z.array(toolSpecSchema).optional(),
    /** The most requests of a call with tools; absent, the loop ends when the model answers in text. */
    maxSteps: z.int().min(1).max(MAX_STEPS).optional(),
    abortSignal: z.instanceof(AbortSignal).optional(),
  })
  .superRefine(({ tools = [], maxSteps }, context) => {
    // The last step runs with tool choice "none": with one step the tools would never be used.
    if (tools.length > 0 && maxSteps !== undefined && maxSteps < 2) context.addIssue({ code: "custom", path: ["maxSteps"], message: "must be at least 2 when there are tools" });
    if (new Set(tools.map((tool) => tool.name)).size !== tools.length) context.addIssue({ code: "custom", path: ["tools"], message: "names must be unique" });
  });

export type ChatInput = z.input<typeof chatInputSchema>;

// OpenRouter takes up to 2048 inputs per request; 128 keeps one call small and leaves batching to the caller.
export const MAX_EMBED_VALUES = 128;
export const MAX_EMBED_VALUE_CHARS = 100_000;
export const MAX_DIMENSIONS = 4000;

export const embedInputSchema = z.strictObject({
  clientId: idSchema,
  botId: idSchema,
  conversationId: idSchema.optional(),
  model: modelSlugSchema,
  dimensions: z.int().min(1).max(MAX_DIMENSIONS),
  values: z.array(z.string().min(1).max(MAX_EMBED_VALUE_CHARS)).min(1).max(MAX_EMBED_VALUES),
  /** The provider the bot pins for its embeddings (MDL-D10). */
  provider: providerChoiceSchema.optional(),
  privacy: privacySchema.optional(),
  abortSignal: z.instanceof(AbortSignal).optional(),
});

export type EmbedInput = z.input<typeof embedInputSchema>;

// One rerank request: a search's candidates, not a corpus. OpenRouter publishes no maximum; the vendors take hundreds or more.
export const MAX_RERANK_DOCUMENTS = 100;
export const MAX_RERANK_QUERY_CHARS = 10_000;

export const rerankInputSchema = z
  .strictObject({
    clientId: idSchema,
    botId: idSchema,
    conversationId: idSchema.optional(),
    model: modelSlugSchema,
    query: z.string().min(1).max(MAX_RERANK_QUERY_CHARS),
    documents: z.array(z.string().min(1).max(MAX_EMBED_VALUE_CHARS)).min(1).max(MAX_RERANK_DOCUMENTS),
    /** How many of the best documents to get back. */
    topN: z.int().min(1).max(MAX_RERANK_DOCUMENTS),
    provider: providerChoiceSchema.optional(),
    privacy: privacySchema.optional(),
    abortSignal: z.instanceof(AbortSignal).optional(),
  })
  .refine(({ topN, documents }) => topN <= documents.length, { path: ["topN"], message: "must not exceed the documents" });

export type RerankInput = z.input<typeof rerankInputSchema>;

// Ceilings of MDL-D17 on what goes in: generous for one analysis request, and well below the chat ones.
export const MAX_OBJECT_SYSTEM_CHARS = 20_000;
export const MAX_OBJECT_PROMPT_CHARS = 100_000;

export const objectInputSchema = z.strictObject({
  clientId: idSchema,
  botId: idSchema,
  conversationId: idSchema.optional(),
  appearanceId: idSchema.optional(),
  purpose: z.literal("analytics"),
  model: modelSlugSchema,
  schema: z.instanceof(z.ZodObject),
  system: z.string().min(1).max(MAX_OBJECT_SYSTEM_CHARS),
  prompt: z.string().min(1).max(MAX_OBJECT_PROMPT_CHARS),
  /** The provider the instance pins for its analytics (MDL-D17). */
  provider: providerChoiceSchema.optional(),
  privacy: privacySchema.optional(),
  abortSignal: z.instanceof(AbortSignal).optional(),
});

/** What `generateObject` takes: the validated shape, with the caller's own Zod object so the result is typed from it. */
export type ObjectInput<S extends z.ZodObject = z.ZodObject> = Omit<z.input<typeof objectInputSchema>, "schema"> & { schema: S };
