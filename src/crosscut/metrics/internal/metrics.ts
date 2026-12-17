import { z } from "zod";

import { botInsights, clientInsights, type BotInsights } from "@/cores/analytics";
import { countConversations, countFeedback, countMessages, minutesSavedByTools, toolUses, type FeedbackCount, type ToolUse } from "@/cores/conversations";
import { countLeads, deliveredContacts, minutesSavedByContacts, type DeliveredContacts } from "@/cores/leads";
import { tokenUsage } from "@/cores/models";
import { isUuid, parseInput, type Scope } from "@/platform/domain";

/** What happened in a month: of a client, a bot or an appearance. Never money. */
export interface Figures {
  /** Conversations created in the month with at least one visitor message. */
  conversations: number;
  /** Visitor and assistant messages written in the month. */
  messages: number;
  /** Leads created in the month. */
  contacts: number;
  /** Tokens of every purpose used in the month. */
  inputTokens: number;
  outputTokens: number;
}

export interface BotMetrics {
  month: string;
  totals: Figures;
  /** The minutes of work that the bot's flows reported as saved in the month, an estimate of theirs. Not split by appearance (MET-D5). */
  timeSavedMinutes: number;
  /** Visitor ratings of assistant answers given in the month, by `feedback_at`; not split by appearance. */
  feedback: FeedbackCount;
  /** By appearance id; `""` holds the tokens of the calls that have none (embeddings, and rows older than the column). A group with nothing is absent. */
  byAppearance: Record<string, Figures>;
  /** The conversations analysed in the month, by the moment of the analysis. */
  insights: BotInsights;
}

export interface ClientMetrics extends BotMetrics {
  /** By bot id; a bot with nothing is absent. */
  byBot: Record<string, Figures>;
}

/** Where the minutes of a bot's month come from: its tools by name, and the contacts its webhook accepted. */
export interface BotTimeSaved {
  tools: ToolUse[];
  contacts: DeliveredContacts;
}

/** The first day of a UTC month, `YYYY-MM-01`. */
const monthSchema = z.string("invalid").regex(/^(19[7-9]\d|2\d{3})-(0[1-9]|1[0-2])-01$/, "invalid");
// A uuid is the same id in any case for the uuid columns and not for the text ones: one spelling for all the reads.
const id = z
  .string()
  .max(128)
  .transform((value) => (isUuid(value) ? value.toLowerCase() : value));
const clientSchema = z.strictObject({ clientId: id, month: monthSchema });
const botSchema = z.strictObject({ botId: id, month: monthSchema });

/** The month as `[since, until)`. */
function windowOf(month: string): { since: Date; until: Date } {
  const since = new Date(`${month}T00:00:00Z`);
  return { since, until: new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + 1, 1)) };
}

const nothing = (): Figures => ({ conversations: 0, messages: 0, contacts: 0, inputTokens: 0, outputTokens: 0 });

const totalFeedback = (groups: Record<string, FeedbackCount>): FeedbackCount =>
  Object.values(groups).reduce((total, group) => ({ positive: total.positive + group.positive, negative: total.negative + group.negative }), {
    positive: 0,
    negative: 0,
  });

/** The four grouped reads of the cores, one row per group with some figure above zero. The scope is theirs to apply. */
async function figuresBy(
  scope: Scope,
  by: "bot" | "appearance",
  subject: { clientId: string } | { botId: string },
  window: { since: Date; until: Date },
): Promise<Record<string, Figures>> {
  const input = { by, ...window, ...subject };
  const [conversations, messages, contacts, tokens] = await Promise.all([
    countConversations(scope, { ...input, date: "created" }),
    countMessages(scope, input),
    countLeads(scope, input),
    tokenUsage(scope, input),
  ]);
  const keys = new Set([conversations, messages, contacts, tokens].flatMap((read) => Object.keys(read)));
  const groups = [...keys].map((key): [string, Figures] => [
    key,
    { ...nothing(), conversations: conversations[key] ?? 0, messages: messages[key] ?? 0, contacts: contacts[key] ?? 0, ...tokens[key] },
  ]);
  // `tokenUsage` has a row for a call that used no tokens (a failed one): that is not a group with something.
  return Object.fromEntries(groups.filter(([, figures]) => Object.values(figures).some((value) => value !== 0)));
}

/** Every row belongs to exactly one appearance group (`""` included), so their sum is the whole. */
const totalOf = (groups: Record<string, Figures>): Figures =>
  Object.values(groups).reduce((total, group) => {
    for (const key of Object.keys(total) as (keyof Figures)[]) total[key] += group[key];
    return total;
  }, nothing());

/**
 * The minutes saved in the month by the tool calls (by the date of the call) and the contacts (by that of the contact).
 * Asked for after the other reads and not beside them: on a very busy month those already fill the shared memory of a
 * Postgres container (MET-D5).
 */
async function minutesSaved(scope: Scope, subject: { clientId: string } | { botId: string }, window: { since: Date; until: Date }): Promise<number> {
  const input = { by: "client", ...window, ...subject } as const;
  const reads = await Promise.all([minutesSavedByTools(scope, input), minutesSavedByContacts(scope, input)]);
  return reads.flatMap((read) => Object.values(read)).reduce((total, minutes) => total + minutes, 0);
}

/**
 * The month of one client: in total, per bot and per appearance, with the summary of its analyses. A client user
 * asking for another client gets what an unknown or malformed id gets: zeros and the empty summary (MET-D3).
 */
export async function clientMetrics(scope: Scope, input: { clientId: string; month: string }): Promise<ClientMetrics> {
  const { clientId, month } = parseInput(clientSchema, input);
  const window = windowOf(month);
  const [byBot, byAppearance, insights, feedbackGroups] = await Promise.all([
    figuresBy(scope, "bot", { clientId }, window),
    figuresBy(scope, "appearance", { clientId }, window),
    clientInsights(scope, { clientId, from: window.since, to: window.until }),
    countFeedback(scope, { by: "appearance", clientId, ...window }),
  ]);
  const timeSavedMinutes = await minutesSaved(scope, { clientId }, window);
  return { month, totals: totalOf(byAppearance), timeSavedMinutes, feedback: totalFeedback(feedbackGroups), byBot, byAppearance, insights };
}

/** The month of one bot, as `clientMetrics` without the split by bot; another client's bot answers as an unknown one. */
export async function botMetrics(scope: Scope, input: { botId: string; month: string }): Promise<BotMetrics> {
  const { botId, month } = parseInput(botSchema, input);
  const window = windowOf(month);
  const [byAppearance, insights, feedbackGroups] = await Promise.all([
    figuresBy(scope, "appearance", { botId }, window),
    botInsights(scope, { botId, from: window.since, to: window.until }),
    countFeedback(scope, { by: "appearance", botId, ...window }),
  ]);
  const timeSavedMinutes = await minutesSaved(scope, { botId }, window);
  return { month, totals: totalOf(byAppearance), timeSavedMinutes, feedback: totalFeedback(feedbackGroups), byAppearance, insights };
}

/**
 * The month's uses and minutes of one bot, tool by tool, and of its contacts. Admin only (both reads assert it): the
 * names of the tools are internal, and a client user only gets the total of `botMetrics`.
 */
export async function botTimeSaved(scope: Scope, input: { botId: string; month: string }): Promise<BotTimeSaved> {
  const { botId, month } = parseInput(botSchema, input);
  const window = windowOf(month);
  const [tools, contacts] = await Promise.all([toolUses(scope, { botId, ...window }), deliveredContacts(scope, { botId, ...window })]);
  return { tools, contacts };
}
