import { z } from "zod";

import { isModelSlug, isProviderSlug, providerSlugField, REASONING_EFFORTS } from "@/cores/models";
import { InvalidInputError, parseInput } from "@/platform/domain";
import { normalizeDomain } from "@/platform/validation";
import { isVisitorLanguage, VISITOR_LANGUAGES, type VisitorLanguage } from "@/platform/i18n/visitor-languages";

import type { AgentSettings } from "./types";
import { BOT_LIMITS } from "./limits";

export const MAX_NAME_CHARS = 120;
export const MAX_PROMPT_CHARS = BOT_LIMITS.promptChars;
// OpenRouter documents at most 3 fallback models per request.
export const MAX_FALLBACK_MODELS = 3;

const nameSchema = z.string().trim().min(1, "required").max(MAX_NAME_CHARS, "too_long");
const promptSchema = z.string().trim().min(1, "required").max(MAX_PROMPT_CHARS, "too_long");
const fallbackSchema = z.string().trim().refine(isModelSlug, "invalid");
// An empty main model is "required" (the first issue of a field is the one reported), anything else that is not an id "invalid".
const modelSchema = z.string().trim().min(1, "required").refine(isModelSlug, "invalid");
const fallbacksSchema = z.array(fallbackSchema).max(MAX_FALLBACK_MODELS, "too_many");
// Lowercase, as OpenRouter writes them; null (or an empty field) is "OpenRouter chooses" (BOT-D13).
const providerSchema = providerSlugField.nullable();

// Exact host names, normalized as an appearance's domains are; repeated ones are dropped (BOT-D15).
const imageHostsSchema = z
  .array(
    z.string().transform((entry, context) => {
      const host = normalizeDomain(entry);
      if (host === null) context.addIssue({ code: "custom", message: "invalid" });
      return host ?? entry;
    }),
  )
  .transform((hosts) => [...new Set(hosts)])
  .refine((hosts) => hosts.length <= BOT_LIMITS.imageHosts, "too_many");

// The optional settings of the agent: null is "not set" and an invalid value is `invalid`, out of range `too_small` or `too_large`.
const reasoningEffortSchema = z.enum(REASONING_EFFORTS, "invalid").nullable();
const limitSchema = ({ min, max }: { min: number; max: number }) =>
  z.int("invalid").min(min, "too_small").max(max, "too_large").nullable();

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
  reasoningEffort: reasoningEffortSchema.optional(),
  maxOutputTokens: limitSchema(BOT_LIMITS.maxOutputTokens).optional(),
  turnTimeoutSeconds: limitSchema(BOT_LIMITS.turnTimeoutSeconds).optional(),
  toolTimeoutSeconds: limitSchema(BOT_LIMITS.toolTimeoutSeconds).optional(),
  maxSteps: limitSchema(BOT_LIMITS.maxSteps).optional(),
  maxToolCalls: limitSchema(BOT_LIMITS.maxToolCalls).optional(),
  historyMessages: limitSchema(BOT_LIMITS.historyMessages).optional(),
  mcpConcurrentCalls: limitSchema(BOT_LIMITS.mcpConcurrentCalls).optional(),
  provider: providerSchema.optional(),
  providerOnly: z.boolean().optional(),
  imageHosts: imageHostsSchema.optional(),
});

export type CreateBotInput = z.input<typeof createBotSchema>;
export type AgentConfigPatch = z.input<typeof agentPatchSchema>;

/** The fields of the agent configuration, in the order versions use for changed_fields and comparisons. */
export const AGENT_CONFIG_FIELDS = [
  "systemPrompt",
  "model",
  "fallbackModels",
  "zdr",
  "reasoningEffort",
  "maxOutputTokens",
  "turnTimeoutSeconds",
  "toolTimeoutSeconds",
  "maxSteps",
  "maxToolCalls",
  "historyMessages",
  "mcpConcurrentCalls",
  "provider",
  "providerOnly",
  "imageHosts",
] as const;

export type AgentConfigField = (typeof AGENT_CONFIG_FIELDS)[number];

/** The snapshot schema version written by this build (BOT-D16). */
export const AGENT_SNAPSHOT_VERSION = 1;

const promptSnapshotSchema = z
  .string()
  .min(1, "required")
  .max(MAX_PROMPT_CHARS, "too_long")
  .refine((value) => value.trim().length > 0, "required")
  .refine((value) => value === value.trim(), "invalid");
const modelSnapshotSchema = z.string().refine(isModelSlug, "invalid");
const fallbackSnapshotSchema = z.string().refine(isModelSlug, "invalid");
const providerSnapshotSchema = z.string().refine(isProviderSlug, "invalid").nullable();
const imageHostsSnapshotSchema = z
  .array(z.string().refine((host) => normalizeDomain(host) === host, "invalid"))
  .max(BOT_LIMITS.imageHosts, "too_many")
  .refine((hosts) => new Set(hosts).size === hosts.length, "duplicate");

const agentSnapshotSchema = z.strictObject({
  systemPrompt: promptSnapshotSchema,
  model: modelSnapshotSchema,
  fallbackModels: z.array(fallbackSnapshotSchema).max(MAX_FALLBACK_MODELS, "too_many"),
  zdr: z.boolean(),
  reasoningEffort: z.enum(REASONING_EFFORTS, "invalid").nullable(),
  maxOutputTokens: limitSchema(BOT_LIMITS.maxOutputTokens),
  turnTimeoutSeconds: limitSchema(BOT_LIMITS.turnTimeoutSeconds),
  toolTimeoutSeconds: limitSchema(BOT_LIMITS.toolTimeoutSeconds),
  maxSteps: limitSchema(BOT_LIMITS.maxSteps),
  maxToolCalls: limitSchema(BOT_LIMITS.maxToolCalls),
  historyMessages: limitSchema(BOT_LIMITS.historyMessages),
  mcpConcurrentCalls: limitSchema(BOT_LIMITS.mcpConcurrentCalls),
  provider: providerSnapshotSchema,
  providerOnly: z.boolean(),
  imageHosts: imageHostsSnapshotSchema,
});

/** The rules that relate the model to its fallbacks, checked on the final values of a create or an update. */
export function checkFallbacks(model: string, fallbackModels: readonly string[]): void {
  if (new Set(fallbackModels).size !== fallbackModels.length) throw new InvalidInputError({ fallbackModels: "duplicate" });
  if (fallbackModels.includes(model)) throw new InvalidInputError({ fallbackModels: "same_as_model" });
}

/** The cross-field rules of a complete stored agent configuration (BOT-D16). */
export function checkAgentSnapshot(settings: {
  model: string;
  fallbackModels: readonly string[];
  provider: string | null;
  providerOnly: boolean;
}): void {
  checkFallbacks(settings.model, settings.fallbackModels);
  if (settings.providerOnly && settings.provider === null) throw new InvalidInputError({ providerOnly: "invalid" });
}

/** Validates a stored snapshot of a known schema version; an unknown version or invalid row is InvalidInputError. */
export function parseAgentSnapshot(schemaVersion: number, raw: unknown): AgentSettings {
  if (schemaVersion !== AGENT_SNAPSHOT_VERSION) throw new InvalidInputError({ schemaVersion: "unsupported" });
  const settings = parseInput(agentSnapshotSchema, raw) as AgentSettings;
  checkAgentSnapshot(settings);
  return settings;
}

/**
 * The visitor languages of a bot (BOT-D14): at least one, all from the catalogue, none twice, and the default among
 * them. Errors land on the field as a whole (`languages`, `defaultLanguage`), which is what the panel shows. The
 * languages come out in the catalogue's order, whatever order they were sent in.
 */
export const botLanguagesSchema = z
  .strictObject({
    languages: z.array(z.string(), "invalid").max(VISITOR_LANGUAGES.length, "too_many"),
    defaultLanguage: z.string("invalid"),
  })
  .transform((value, context) => {
    const fail = (field: "languages" | "defaultLanguage", message: string) => context.addIssue({ code: "custom", message, path: [field] });
    const languages = value.languages.filter(isVisitorLanguage);
    let languagesValid = false;
    if (value.languages.length === 0) fail("languages", "required");
    else if (languages.length !== value.languages.length) fail("languages", "invalid");
    else if (new Set(languages).size !== languages.length) fail("languages", "duplicate");
    else languagesValid = true;
    const defaultLanguage = value.defaultLanguage;
    if (!isVisitorLanguage(defaultLanguage)) fail("defaultLanguage", "invalid");
    // Only against a valid list: with none ticked, `languages` already says what to fix.
    else if (languagesValid && !languages.includes(defaultLanguage)) fail("defaultLanguage", "not_active");
    return {
      languages: VISITOR_LANGUAGES.filter((language) => languages.includes(language)),
      defaultLanguage: defaultLanguage as VisitorLanguage,
    };
  });

export type BotLanguagesInput = z.input<typeof botLanguagesSchema>;

/** The active languages as readers get them: the default first, then the rest in the catalogue's order. */
export function defaultFirst(languages: readonly VisitorLanguage[], defaultLanguage: VisitorLanguage): VisitorLanguage[] {
  return [defaultLanguage, ...VISITOR_LANGUAGES.filter((language) => language !== defaultLanguage && languages.includes(language))];
}
