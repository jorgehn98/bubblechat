import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { ANALYTICS_LIMITS, FLAGS, INTENTS, RESOLUTIONS, SENTIMENTS, STATUSES } from "./internal/rules";

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/** The one row of settings (id 1), absent until the admin first sets something: no model means the analysis is off. */
export const anaSettings = pgTable(
  "ana_settings",
  {
    id: smallint("id").primaryKey().default(1),
    // The OpenRouter id the admin pasted (validated with models.isModelSlug); null turns the analysis off.
    model: text("model"),
    idleMinutes: smallint("idle_minutes").notNull().default(ANALYTICS_LIMITS.idleDefaultMinutes),
    // The OpenRouter provider slug the analysis pins (models.providerSlugField); null lets OpenRouter choose (ANA-D8).
    provider: text("provider"),
    // With a provider: only that one, rather than that one first.
    providerOnly: boolean("provider_only").notNull().default(false),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ana_settings_single_row", sql`${table.id} = 1`),
    check("ana_settings_provider_only_check", sql`not ${table.providerOnly} or ${table.provider} is not null`),
    check("ana_settings_idle_check", sql`${table.idleMinutes} between ${sql.raw(String(ANALYTICS_LIMITS.idleMinMinutes))} and ${sql.raw(String(ANALYTICS_LIMITS.idleMaxMinutes))}`),
  ],
);

/**
 * One row per analysed conversation (ANA-D1). The ids are plain, with no foreign key: the conversation is
 * another core's, and a conversation that goes (retention, erasure) takes its analysis with it through
 * `forgetConversations` or the orphan sweep. A failed run keeps the row, with the code and no content.
 */
export const anaAnalyses = pgTable(
  "ana_analyses",
  {
    conversationId: uuid("conversation_id").primaryKey(),
    clientId: uuid("client_id").notNull(),
    botId: text("bot_id").notNull(),
    appearanceId: text("appearance_id").notNull(),
    // The last message the analysis saw, in whole milliseconds: what `conversations.idleForAnalysis` compares.
    analyzedUntil: timestamp("analyzed_until", { withTimezone: true }).notNull(),
    analyzedAt: timestamp("analyzed_at", { withTimezone: true }).notNull().defaultNow(),
    runs: integer("runs").notNull().default(1),
    status: text("status", { enum: STATUSES }).notNull(),
    errorCode: text("error_code"),
    summaryEs: text("summary_es"),
    summaryEn: text("summary_en"),
    intent: text("intent", { enum: INTENTS }),
    topics: text("topics").array().notNull().default(sql`'{}'::text[]`),
    sentiment: text("sentiment", { enum: SENTIMENTS }),
    resolution: text("resolution", { enum: RESOLUTIONS }),
    unanswered: text("unanswered").array().notNull().default(sql`'{}'::text[]`),
    flag: text("flag", { enum: FLAGS }),
    // The model that answered, for the admin's diagnosis; no read gives it to a client.
    model: text("model").notNull(),
  },
  (table) => [
    check("ana_analyses_runs_check", sql`${table.runs} between 1 and ${sql.raw(String(ANALYTICS_LIMITS.maxRuns))}`),
    check("ana_analyses_status_check", sql`${table.status} in (${inList(STATUSES)})`),
    // A run that worked has its whole answer and no code; a failed one has a code and no answer.
    check(
      "ana_analyses_result_check",
      sql`(${table.status} = 'done' and ${table.errorCode} is null and ${table.summaryEs} is not null and ${table.summaryEn} is not null
        and ${table.intent} is not null and ${table.sentiment} is not null and ${table.resolution} is not null)
        or (${table.status} = 'failed' and ${table.errorCode} ~ '^[a-z0-9_.-]{1,64}$' and ${table.summaryEs} is null and ${table.summaryEn} is null
        and ${table.intent} is null and ${table.sentiment} is null and ${table.resolution} is null and ${table.flag} is null
        and cardinality(${table.topics}) = 0 and cardinality(${table.unanswered}) = 0)`,
    ),
    check("ana_analyses_summary_check", sql`char_length(${table.summaryEs}) <= ${sql.raw(String(ANALYTICS_LIMITS.summaryChars))} and char_length(${table.summaryEn}) <= ${sql.raw(String(ANALYTICS_LIMITS.summaryChars))}`),
    check("ana_analyses_intent_check", sql`${table.intent} in (${inList(INTENTS)})`),
    check("ana_analyses_sentiment_check", sql`${table.sentiment} in (${inList(SENTIMENTS)})`),
    check("ana_analyses_resolution_check", sql`${table.resolution} in (${inList(RESOLUTIONS)})`),
    check("ana_analyses_flag_check", sql`${table.flag} in (${inList(FLAGS)})`),
    // Per-item lengths are the application's (a CHECK cannot loop over an array); these bound the whole.
    check(
      "ana_analyses_lists_check",
      sql`cardinality(${table.topics}) <= ${sql.raw(String(ANALYTICS_LIMITS.topics))} and cardinality(${table.unanswered}) <= ${sql.raw(String(ANALYTICS_LIMITS.unanswered))}
        and char_length(array_to_string(${table.topics}, '')) <= ${sql.raw(String(ANALYTICS_LIMITS.topics * ANALYTICS_LIMITS.topicChars))}
        and char_length(array_to_string(${table.unanswered}, '')) <= ${sql.raw(String(ANALYTICS_LIMITS.unanswered * ANALYTICS_LIMITS.unansweredChars))}`,
    ),
    index("ana_analyses_bot_analyzed_idx").on(table.botId, table.analyzedAt),
    index("ana_analyses_client_analyzed_idx").on(table.clientId, table.analyzedAt),
  ],
);
