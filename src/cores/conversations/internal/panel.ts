import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type CappedPage } from "@/platform/db";
import { afterCursor, cappedCount, cursorAt, pageLimitSchema, totalCapSchema, toPage } from "@/platform/db/cursor";
import { actorOf, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { cnvConversations, cnvMessages, cnvToolCalls } from "../schema";
import { guarded } from "./errors";
import { MAX_TRANSCRIPT_CHARS, MAX_TRANSCRIPT_MESSAGES, MAX_TRANSCRIPT_TOOL_CALLS, type FeedbackValue } from "./rules";
import { EXCERPT_LENGTH, excerpt } from "./text";

/** A conversation as the panel lists it. */
export interface ConversationSummary {
  id: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  language: string;
  startedAt: Date;
  lastMessageAt: Date;
  messageCount: number;
  /** The first visitor message, cut to 200 UTF-16 code units. */
  question: string | null;
  /** The first assistant message after the question, cut like it. */
  answer: string | null;
  /** Opened from the panel's «Probar» view (CNV-D18). */
  test: boolean;
}

export interface TranscriptMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  at: Date;
  complete: boolean;
  feedback: FeedbackValue | null;
}

export interface TranscriptToolCall {
  id: string;
  turnId: string;
  name: string;
  status: "ok" | "error";
  code: string | null;
  durationMs: number;
  /** The input as the caller redacted and recorded it; null when there was none. */
  input: unknown | null;
  resultCount: number | null;
  at: Date;
}

export interface ConversationTranscript {
  conversation: ConversationSummary;
  /** Oldest first: the most recent messages within MAX_TRANSCRIPT_MESSAGES and MAX_TRANSCRIPT_CHARS. */
  messages: TranscriptMessage[];
  /** True when the conversation has older messages than the ones returned. */
  truncated: boolean;
  /**
   * Oldest first, by `at` and then id: the most recent calls, at most MAX_TRANSCRIPT_TOOL_CALLS, of the
   * window the messages cover (when `truncated`, only those at or after the oldest message returned).
   */
  toolCalls: TranscriptToolCall[];
  /** Every tool call of the conversation, whether returned or not. */
  toolCallCount: number;
}

// Years the date filters accept. Postgres rejects years outside its own range
// and a JS Date prints years over 9999 in a form it does not read.
const MIN_YEAR = 1970;
const MAX_YEAR = 2999;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const day = (date: string): Date | undefined => {
  const parsed = new Date(`${date}T00:00:00Z`);
  // The round trip rejects impossible dates such as 02-30, which Date would move to March.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return undefined;
  const year = parsed.getUTCFullYear();
  return year >= MIN_YEAR && year <= MAX_YEAR ? parsed : undefined;
};

/**
 * An ISO 8601 date (`2026-12-09`, a UTC day) or datetime with an offset
 * (`2026-12-09T10:30:00Z`). As `to`, a date means that whole day.
 */
function parseBound(value: string, end: boolean): Date | undefined {
  if (DATE.test(value)) {
    const start = day(value);
    return start && end ? new Date(start.getTime() + 86_400_000) : start;
  }
  const date = DATETIME.exec(value)?.[1];
  if (date === undefined || day(date) === undefined) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

// The panel's filter form sends a blank select or date input as "": no filter.
const blank = (value: string) => (value === "" ? undefined : value);

const boundSchema = z
  .string()
  .max(40, "too_long")
  .refine((value) => value === "" || parseBound(value, false) !== undefined, "invalid")
  .transform(blank);

const listSchema = z.strictObject({
  clientId: z.string().max(64).transform(blank).optional(),
  botId: z.string().max(128, "too_long").transform(blank).optional(),
  appearanceId: z.string().max(128, "too_long").transform(blank).optional(),
  /** Only these conversations (the analysis tabs); an empty list names none. */
  ids: z.array(z.string().max(128, "too_long")).max(100, "too_many").optional(),
  from: boundSchema.optional(),
  to: boundSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
  /** Where `total` stops counting: 10 000 unless a test lowers it. */
  totalCap: totalCapSchema,
});

export type ListConversationsInput = z.input<typeof listSchema>;

// Written with explicit table names: in a single-table select Drizzle prints
// the columns of an sql`` fragment without their table, which would bind them
// to the subquery's own table instead of the row being summarized.
const outer = (column: string) => sql`${sql.identifier("cnv_conversations")}.${sql.identifier(column)}`;
const firstQuestionId = sql`(select q.id from cnv_messages q where q.conversation_id = ${outer("id")} and q.role = 'user' order by q.id limit 1)`;

// Per-row subqueries on cnv_messages_conversation_idx. left() cuts the text in
// the database so a long answer is never loaded; `excerpt` then cuts it to
// code units, which left() (code points) cannot.
const summaryColumns = {
  id: cnvConversations.id,
  clientId: cnvConversations.clientId,
  botId: cnvConversations.botId,
  appearanceId: cnvConversations.appearanceId,
  language: cnvConversations.language,
  test: cnvConversations.test,
  startedAt: cnvConversations.createdAt,
  lastMessageAt: cnvConversations.lastMessageAt,
  messageCount: sql<number>`(select count(*)::int from cnv_messages m where m.conversation_id = ${outer("id")})`,
  question: sql<string | null>`(select left(q.text, ${EXCERPT_LENGTH}) from cnv_messages q where q.conversation_id = ${outer("id")} and q.role = 'user' order by q.id limit 1)`,
  answer: sql<string | null>`(select left(a.text, ${EXCERPT_LENGTH}) from cnv_messages a where a.conversation_id = ${outer("id")} and a.role = 'assistant' and a.id > ${firstQuestionId} order by a.id limit 1)`,
};

function summaryOf(row: {
  id: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  language: string;
  test: boolean;
  startedAt: Date;
  lastMessageAt: Date | null;
  messageCount: number;
  question: string | null;
  answer: string | null;
}): ConversationSummary {
  // Both reads only return conversations with a last message.
  return { ...row, lastMessageAt: row.lastMessageAt ?? row.startedAt, question: excerpt(row.question), answer: excerpt(row.answer) };
}

const emptyPage = (): CappedPage<ConversationSummary> => ({ items: [], nextCursor: null, total: 0, totalCapped: false });

/**
 * A client scope without a valid client id sees nothing. Scopes come from
 * `access.getScope`, which never builds one; this keeps a forged or corrupt
 * scope from reaching a query, or from widening one.
 */
const unusable = (scope: Scope): boolean => scope.kind === "client" && !isUuid(scope.clientId);

/**
 * The conversations that have at least one message, most recent message first.
 * The admin sees every client's, or one client's when it names `clientId`; a
 * client user always gets its own client's, whatever it passes. `from` and `to`
 * filter on the last message: `from` is inclusive; `to` is exclusive when it is
 * a datetime and covers the whole UTC day when it is a date. A malformed id in
 * a filter returns an empty page, like a client id that does not exist, and so
 * does a blank filter: an empty string means no filter.
 *
 * `ids` (100 at most) keeps only those conversations: a malformed id is dropped,
 * and one the scope cannot see is absent like an unknown one. An empty list, or
 * one with nothing valid, is an empty page. The order stays the usual one.
 *
 * `total` counts up to 10 000 matching conversations; `totalCapped` says there are more.
 */
export async function listConversations(scope: Scope, input: ListConversationsInput): Promise<CappedPage<ConversationSummary>> {
  if (unusable(scope)) return emptyPage();
  const { clientId: requested, botId, appearanceId, ids, from, to, cursor, limit, totalCap } = parseInput(listSchema, input);
  const clientId = scope.kind === "client" ? scope.clientId : requested;
  if (clientId !== undefined && !isUuid(clientId)) return emptyPage();
  if ([botId, appearanceId].some((id) => id !== undefined && !idSchema.safeParse(id).success)) return emptyPage();
  const named = ids?.filter(isUuid);
  if (named?.length === 0) return emptyPage();

  const filter = and(
    isNotNull(cnvConversations.lastMessageAt),
    clientId === undefined ? undefined : eq(cnvConversations.clientId, clientId),
    botId === undefined ? undefined : eq(cnvConversations.botId, botId),
    appearanceId === undefined ? undefined : eq(cnvConversations.appearanceId, appearanceId),
    named === undefined ? undefined : inArray(cnvConversations.id, named),
    from === undefined ? undefined : gte(cnvConversations.lastMessageAt, parseBound(from, false) as Date),
    to === undefined ? undefined : lt(cnvConversations.lastMessageAt, parseBound(to, true) as Date),
  );
  // Decoded before the query, so a bad cursor is InvalidCursorError and not a store error.
  const after = afterCursor(cnvConversations.lastMessageAt, cnvConversations.id, cursor, clientId ?? "", isUuid);
  const db = getDb();
  const [rows, { total, totalCapped }] = await guarded(() =>
    Promise.all([
      db
        .select({ ...summaryColumns, cursorAt: cursorAt(cnvConversations.lastMessageAt) })
        .from(cnvConversations)
        .where(and(filter, after))
        .orderBy(desc(cnvConversations.lastMessageAt), desc(cnvConversations.id))
        .limit(limit + 1),
      cappedCount(db, cnvConversations, filter, totalCap),
    ]),
  );
  return { ...toPage(rows, limit, total, ({ cursorAt: _cursor, ...row }) => summaryOf(row), clientId ?? ""), totalCapped };
}

const ownedBy = (scope: Scope, id: string): SQL | undefined =>
  and(eq(cnvConversations.id, id), scope.kind === "client" ? eq(cnvConversations.clientId, scope.clientId) : undefined);

/**
 * One conversation with its messages and tool calls, oldest first: the most recent ones that
 * fit both bounds, at most 1000 messages and 200 000 characters (code points)
 * in total, the newest always included. `truncated` says whether older
 * messages were left out. `toolCalls` are the calls of that same window (the
 * newest 1000 at most) and `toolCallCount` all of the conversation's. Summary,
 * messages, calls and `truncated` come from one snapshot. Null for a malformed id, an unknown one, another client's, or a
 * conversation without messages: all get the same answer. The admin sees every
 * client's.
 */
export async function transcript(scope: Scope, conversationId: string): Promise<ConversationTranscript | null> {
  if (unusable(scope) || !isUuid(conversationId)) return null;
  return guarded(() =>
    getDb().transaction(
      async (tx) => {
        const [row] = await tx
          .select(summaryColumns)
          .from(cnvConversations)
          .where(and(ownedBy(scope, conversationId), isNotNull(cnvConversations.lastMessageAt)));
        if (!row) return null;
        // Same shape as history: a running sum from the newest message back, read
        // in index order, so it stops at the limit.
        const recent = tx
          .select({
            id: cnvMessages.id,
            role: cnvMessages.role,
            text: cnvMessages.text,
            at: cnvMessages.at,
            complete: cnvMessages.complete,
            feedback: cnvMessages.feedback,
            chars: sql<number>`sum(char_length(${cnvMessages.text})) over (order by ${cnvMessages.id} desc)`.as("chars"),
            rank: sql<number>`row_number() over (order by ${cnvMessages.id} desc)`.as("rank"),
          })
          .from(cnvMessages)
          .where(eq(cnvMessages.conversationId, conversationId))
          .orderBy(desc(cnvMessages.id))
          .limit(MAX_TRANSCRIPT_MESSAGES)
          .as("recent");
        const messages = await tx
          .select({ id: recent.id, role: recent.role, text: recent.text, at: recent.at, complete: recent.complete, feedback: recent.feedback })
          .from(recent)
          .where(or(lte(recent.chars, MAX_TRANSCRIPT_CHARS), eq(recent.rank, 1)))
          .orderBy(asc(recent.id));
        const oldest = messages[0];
        const [older] = oldest
          ? await tx
              .select({ id: cnvMessages.id })
              .from(cnvMessages)
              .where(and(eq(cnvMessages.conversationId, conversationId), lt(cnvMessages.id, oldest.id)))
              .limit(1)
          : [];
        const truncated = older !== undefined;
        const inWindow = and(eq(cnvToolCalls.conversationId, conversationId), truncated && oldest ? gte(cnvToolCalls.at, oldest.at) : undefined);
        const [newest, [total]] = await Promise.all([
          tx
            .select({
              id: cnvToolCalls.id,
              turnId: cnvToolCalls.turnId,
              name: cnvToolCalls.name,
              status: cnvToolCalls.status,
              code: cnvToolCalls.code,
              durationMs: cnvToolCalls.durationMs,
              input: cnvToolCalls.input,
              resultCount: cnvToolCalls.resultCount,
              at: cnvToolCalls.at,
            })
            .from(cnvToolCalls)
            .where(inWindow)
            .orderBy(desc(cnvToolCalls.at), desc(cnvToolCalls.id))
            .limit(MAX_TRANSCRIPT_TOOL_CALLS),
          tx.select({ total: count() }).from(cnvToolCalls).where(eq(cnvToolCalls.conversationId, conversationId)),
        ]);
        return { conversation: summaryOf(row), messages, truncated, toolCalls: newest.toReversed(), toolCallCount: total?.total ?? 0 };
      },
      { isolationLevel: "repeatable read" },
    ),
  );
}

/**
 * The client a conversation belongs to, for the scope that can see it: the admin sees every one, a client
 * user its own client's. Null for a malformed id, an unknown one or another client's, all the same
 * answer. Unlike `transcript` it also sees a conversation without messages, which `deleteConversation`
 * can delete (CNV-D9): `privacy` asks it before releasing the cost pointer of a conversation it is about
 * to delete, so it never touches one the scope cannot delete.
 */
export async function conversationClient(scope: Scope, conversationId: string): Promise<string | null> {
  if (unusable(scope) || !isUuid(conversationId)) return null;
  const [row] = await guarded(() => getDb().select({ clientId: cnvConversations.clientId }).from(cnvConversations).where(ownedBy(scope, conversationId)));
  return row?.clientId ?? null;
}

/**
 * Deletes a conversation and its messages, and records who did it. A client
 * user can delete its own client's conversations; a malformed, unknown or
 * another client's id is NotFoundError. A turn still streaming into it fails
 * its assistant write with ConversationsStoreError (FK, 23503): expected.
 */
export async function deleteConversation(scope: Scope, conversationId: string): Promise<void> {
  if (unusable(scope) || !isUuid(conversationId)) throw new NotFoundError();
  await guarded(() =>
    getDb().transaction(async (tx) => {
      const [row] = await tx
        .delete(cnvConversations)
        .where(ownedBy(scope, conversationId))
        .returning({ id: cnvConversations.id, clientId: cnvConversations.clientId });
      if (!row) throw new NotFoundError();
      await record(actorOf(scope), { type: "conversation", id: row.id, clientId: row.clientId }, { action: "conversation.delete" }, tx);
    }),
  );
}