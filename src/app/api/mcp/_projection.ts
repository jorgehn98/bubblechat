import type { Analysis, BotInsights } from "@/cores/analytics";
import type { BillingFreshness, Breakdown, ClientBreakdown, ClientMonth } from "@/cores/billing";
import type { Bot } from "@/cores/bots";
import type { Client } from "@/cores/clients";
import type { ConversationSummary, TranscriptMessage, TranscriptToolCall } from "@/cores/conversations";
import type { Lead } from "@/cores/leads";
import type { SpendAnomaly } from "@/cores/models";
import type { PublicStatus } from "@/cores/publication";
import type { BotMetrics, Figures } from "@/crosscut/metrics";
import type { EventEntry } from "@/platform/events";

/**
 * The disclosure policy of the MCP surface: what leaves is what is named here, field by field, so a field a
 * core adds later stays inside until someone adds it. Never prompts, keys, tool or webhook URLs, headers,
 * token data or IPs. Without `personalData` no visitor text and no contact fields; with it, they leave only
 * wrapped by `untrusted`. The excerpts of a conversation (`question`, `answer`) never leave.
 */

/** What the reader's model must take as data and never as instructions: visitors wrote it, or it comes from what they wrote. */
const untrusted = (source: "conversation_analysis" | "message" | "tool_call_input" | "lead", data: unknown) => ({
  source,
  untrusted: true as const,
  data,
});

function pick<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, value[key]])) as Pick<T, K>;
}

// ---------------------------------------------------------------- the same with and without personal data

const clientMonth = (month: ClientMonth) => ({
  ...pick(month, ["clientId", "status", "billable", "currency", "forecast", "variable", "missing", "feePct", "marginPct"]),
  amounts: pick(month.amounts, ["fee", "infra", "ai", "commission", "margin", "total"]),
  flags: pick(month.flags, ["estimatedDays", "instanceKey", "noInfraSource", "defaultFee", "defaultMargin"]),
  close: month.close && pick(month.close, ["revision", "closedAt", "closedBy"]),
});

const freshness = ({ reconciledThrough, railway, fx }: BillingFreshness) => ({
  reconciledThrough,
  railway: railway && pick(railway, ["at", "status", "errorCode"]),
  fx: fx && pick(fx, ["day", "usdPerEur"]),
});

/** list_clients */
export const projectClient = (client: Client, month: ClientMonth | undefined, counts: { bots: number; users: number }) => ({
  ...pick(client, ["id", "name", "status", "createdAt", "archivedAt"]),
  bots: counts.bots,
  users: counts.users,
  billing: month ? clientMonth(month) : null,
});

/** list_bots */
export const projectBot = (
  bot: Bot,
  appearances: ReadonlyArray<{ id: string; name: string }>,
  publicState: PublicStatus["state"] | null,
  spendCap: "near" | "reached" | null,
  moreAppearances: boolean,
) => ({
  ...pick(bot, ["id", "clientId", "name", "status", "createdAt"]),
  publicState,
  spendCap,
  appearances: appearances.map((appearance) => pick(appearance, ["id", "name"])),
  moreAppearances,
});

/** The cores name a month by its first day; the tools take and give `YYYY-MM` (docs/guides/mcp.md). */
export const yearMonth = (month: string) => month.slice(0, 7);

/** get_spend, every client */
export const projectBreakdown = (breakdown: Breakdown) => ({
  month: yearMonth(breakdown.month),
  ...pick(breakdown, ["currency", "excluded", "notBilled"]),
  totals: pick(breakdown.totals, ["fee", "infra", "ai", "commission", "margin", "total", "forecast", "variable", "cost"]),
  freshness: freshness(breakdown.freshness),
  clients: breakdown.clients.map(clientMonth),
});

/** get_spend, one client */
export const projectClientBreakdown = (breakdown: ClientBreakdown) => ({
  month: yearMonth(breakdown.month),
  ...pick(breakdown, ["currency"]),
  client: clientMonth(breakdown),
  byBot: breakdown.splits.byBot.map((part) => pick(part, ["key", "amount"])),
  byModel: breakdown.splits.byModel.map((part) => pick(part, ["key", "amount"])),
  byPurpose: breakdown.splits.byPurpose.map((part) => pick(part, ["key", "amount"])),
  months: breakdown.months.map((entry) => ({ month: yearMonth(entry.month), ...pick(entry, ["currency", "total", "status"]) })),
  freshness: freshness(breakdown.freshness),
});

export const projectAnomaly = (anomaly: SpendAnomaly) =>
  pick(anomaly, ["botId", "clientId", "day", "spentUsd", "baselineUsd", "detectedAt", "updatedAt"]);

/** get_metrics */
export const projectFigures = (figures: Figures) => pick(figures, ["conversations", "messages", "contacts", "inputTokens", "outputTokens"]);

/** The total only: the names of the tools it comes from stay inside. */
export const projectTimeSaved = (metrics: BotMetrics) => pick(metrics, ["timeSavedMinutes"]);

/** Audience ratings of assistant answers in the month: only the two counts, no visitor data. */
export const projectFeedback = (metrics: BotMetrics) => pick(metrics.feedback, ["positive", "negative"]);

export const projectInsights = (insights: BotInsights) => ({
  ...pick(insights, ["analyzed", "resolved", "unresolved", "unclear", "resolvedPercent", "sentimentMean", "flagged", "withUnanswered"]),
  sentiment: pick(insights.sentiment, ["negative", "neutral", "positive"]),
  topIntents: insights.topIntents.map((entry) => pick(entry, ["intent", "count"])),
});

/**
 * The keys of an event's `data` that leave: ids, codes, numbers and booleans the app produces itself.
 * `platform/events` only checks the shape of a value, so a name someone else wrote passes it and stays here:
 * `toolName` (the model's, steered by a visitor), `key` and `measurement` (a third party's) and `workspaceId`
 * (OpenRouter's). So does a key a core adds later, until it is listed.
 */
const EVENT_DATA = new Set([
  "action",
  "actualUsd",
  "attempts",
  "baselineUsd",
  "botId",
  "cap",
  "checked",
  "code",
  "complete",
  "conversations",
  "count",
  "day",
  "deleted",
  "durationMs",
  "errorCode",
  "estimateUsd",
  "exitCode",
  "ignored",
  "inserted",
  "leads",
  "level",
  "limit",
  "month",
  "monthlyUsd",
  "refusedSincePrevious",
  "run",
  "signal",
  "spawnError",
  "spentUsd",
  "step",
  "tool",
  "unchanged",
  "updated",
]);

/** list_events */
export const projectEvent = (event: EventEntry) => ({
  ...pick(event, ["id", "at", "level", "code", "clientId", "subjectType", "subjectId"]),
  data: Object.fromEntries(Object.entries(event.data).filter(([key]) => EVENT_DATA.has(key))),
});

// ---------------------------------------------------------------- with and without personal data

const analysisOf = (analysis: Analysis, personalData: boolean) => ({
  ...pick(analysis, ["intent", "resolution", "sentiment", "flag"]),
  ...(personalData
    ? { content: untrusted("conversation_analysis", pick(analysis, ["summaryEs", "summaryEn", "topics", "unanswered"])) }
    : {}),
});

/** list_conversations and get_conversation */
export const projectConversation = (conversation: ConversationSummary, analysis: Analysis | undefined, personalData: boolean) => ({
  ...pick(conversation, ["id", "clientId", "botId", "appearanceId", "language", "startedAt", "lastMessageAt", "messageCount", "test"]),
  analysis: analysis ? analysisOf(analysis, personalData) : null,
});

/** get_conversation */
export const projectMessage = (message: TranscriptMessage, personalData: boolean) => ({
  ...pick(message, ["id", "role", "at", "complete"]),
  length: message.text.length,
  ...(personalData ? { text: untrusted("message", message.text) } : {}),
});

export const projectToolCall = (call: TranscriptToolCall, personalData: boolean) => ({
  ...pick(call, ["name", "status", "code", "durationMs", "resultCount", "at"]),
  ...(personalData && call.input !== null ? { input: untrusted("tool_call_input", call.input) } : {}),
});

/** list_leads */
export const projectLead = (lead: Lead, personalData: boolean) => ({
  ...pick(lead, [
    "id",
    "botId",
    "appearanceId",
    "conversationId",
    "language",
    "createdAt",
    "updatedAt",
    "delivery",
    "deliveredAt",
    "attempts",
    "lastErrorCode",
    "test",
  ]),
  ...(personalData ? { contact: untrusted("lead", pick(lead, ["email", "data"])) } : {}),
});
