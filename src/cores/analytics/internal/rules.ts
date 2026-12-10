import { z } from "zod";

import { isModelSlug } from "@/cores/models";

/** The closed list of intents, so they can be counted across conversations; the topics stay free (stage-04 §3.5). */
export const INTENTS = ["product_info", "price", "availability", "order_status", "technical", "contact_request", "complaint", "other"] as const;
export const SENTIMENTS = ["negative", "neutral", "positive"] as const;
export const RESOLUTIONS = ["resolved", "unresolved", "unclear"] as const;
export const FLAGS = ["human_requested", "complaint", "abuse", "bot_error", "other"] as const;
export const STATUSES = ["done", "failed"] as const;

export type Intent = (typeof INTENTS)[number];
export type Sentiment = (typeof SENTIMENTS)[number];
export type Resolution = (typeof RESOLUTIONS)[number];
export type Flag = (typeof FLAGS)[number];

export const ANALYTICS_LIMITS = {
  /** A conversation is analysed this many times at most, whatever the result (ANA-D4). */
  maxRuns: 3,
  summaryChars: 400,
  /** What the prompt asks of a summary: well under the limit above, because an answer over it is lost whole. */
  summaryTargetChars: 300,
  topics: 5,
  topicChars: 40,
  unanswered: 5,
  unansweredChars: 200,
  /** Conversations analysed per pass, and at once. */
  perPass: 25,
  concurrency: 2,
  /** Only conversations whose last message is this recent are analysed. */
  windowDays: 7,
  /**
   * Output budget of one analysis, reasoning tokens included. Stage-04 §3.5/§7 say 800, but measured with the real
   * model (ANA-D3) it cut 8 of 40 first attempts, and 2000 still cut 3 of 15 of conversations in English (T59).
   */
  maxOutputTokens: 4000,
  /** A failed run is tried again only after this long, so a short outage of the provider does not spend the 3 runs. */
  failedRetryMinutes: 30,
  /** Entries of what is already analysed that one pass passes to `idleForAnalysis`, the most it takes. */
  maxHints: 10_000,
  /** Idle minutes the admin may set, and the default. */
  idleMinMinutes: 10,
  idleMaxMinutes: 240,
  idleDefaultMinutes: 30,
} as const;

/**
 * What the model must return: a closed object with bounded lengths. The same bounds are repeated as CHECKs in the
 * table. An answer that does not fit is a `schema_mismatch` of `models`, a failed run and not a truncated one.
 */
export const analysisSchema = z.strictObject({
  summaryEs: z.string().min(1).max(ANALYTICS_LIMITS.summaryChars),
  summaryEn: z.string().min(1).max(ANALYTICS_LIMITS.summaryChars),
  intent: z.enum(INTENTS),
  topics: z.array(z.string().min(1).max(ANALYTICS_LIMITS.topicChars)).max(ANALYTICS_LIMITS.topics),
  sentiment: z.enum(SENTIMENTS),
  resolution: z.enum(RESOLUTIONS),
  unanswered: z.array(z.string().min(1).max(ANALYTICS_LIMITS.unansweredChars)).max(ANALYTICS_LIMITS.unanswered),
  flag: z.enum(FLAGS).nullable(),
});

export type AnalysisObject = z.output<typeof analysisSchema>;

/**
 * Variant suffixes of an OpenRouter id (`vendor/model:online`) that change where the transcript goes. `:online` adds web
 * search, which sends content derived from the conversation to a search provider that `data_collection: "deny"` does not cover.
 */
const DATA_FLOW_VARIANTS = new Set(["online"]);

/** True when the id carries a variant that sends data beyond the model's provider. */
export const hasDataFlowVariant = (slug: string): boolean => slug.split(":").slice(1).some((variant) => DATA_FLOW_VARIANTS.has(variant));

/** What the admin may change; a field left out stays as it is, and `model: null` turns the analysis off. */
export const settingsPatchSchema = z.strictObject({
  model: z
    .string("invalid")
    .refine(isModelSlug, "invalid")
    .refine((slug) => !hasDataFlowVariant(slug), "variant_not_allowed")
    .nullable()
    .optional(),
  idleMinutes: z
    .int("invalid")
    .min(ANALYTICS_LIMITS.idleMinMinutes, "too_small")
    .max(ANALYTICS_LIMITS.idleMaxMinutes, "too_large")
    .optional(),
});

export type AnalyticsSettingsPatch = z.input<typeof settingsPatchSchema>;
