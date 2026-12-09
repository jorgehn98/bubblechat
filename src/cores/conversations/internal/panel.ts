import { and, count, desc, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type Page } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage } from "@/platform/db/cursor";
import { actorOf, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { cnvConversations, cnvMessages } from "../schema";
import { guarded } from "./errors";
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
}

export interface TranscriptMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  at: Date;
  complete: boolean;
}

export interface ConversationTranscript {
  conversation: ConversationSummary;
  /** Oldest first: the most recent MAX_TRANSCRIPT_MESSAGES of the conversation. */
  messages: TranscriptMessage[];
  /** True when the conversation has older messages than the ones returned. */
  truncated: boolean;
}

export const MAX_TRANSCRIPT_MESSAGES = 1000;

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

const boundSchema = z
  .string()
  .max(40, "too_long")
  .refine((value) => parseBound(value, false) !== undefined, "invalid");

const listSchema = z.strictObject({
  clientId: z.string().max(64).optional(),
  botId: z.string().max(128, "too_long").optional(),
  appearanceId: z.string().max(128, "too_long").optional(),
  from: boundSchema.optional(),
  to: boundSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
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
  startedAt: Date;
  lastMessageAt: Date | null;
  messageCount: number;
  question: string | null;
  answer: string | null;
}): ConversationSummary {
  // Both reads only return conversations with a last message.
  return { ...row, lastMessageAt: row.lastMessageAt ?? row.startedAt, question: excerpt(row.question), answer: excerpt(row.answer) };
}

const emptyPage = (): Page<ConversationSummary> => ({ items: [], nextCursor: null, total: 0 });

/**
 * The conversations that have at least one message, most recent message first.
 * The admin sees every client's, or one client's when it names `clientId`; a
 * client user always gets its own client's, whatever it passes. `from` and `to`
 * filter on the last message: `from` is inclusive; `to` is exclusive when it is
 * a datetime and covers the whole UTC day when it is a date. A malformed id in
 * a filter returns an empty page, like a client id that does not exist.
 */
export async function listConversations(scope: Scope, input: ListConversationsInput): Promise<Page<ConversationSummary>> {
  const { clientId: requested, botId, appearanceId, from, to, cursor, limit } = parseInput(listSchema, input);
  const clientId = scope.kind === "client" ? scope.clientId : requested;
  if (clientId !== undefined && !isUuid(clientId)) return emptyPage();
  if ([botId, appearanceId].some((id) => id !== undefined && !idSchema.safeParse(id).success)) return emptyPage();

  const filter = and(
    isNotNull(cnvConversations.lastMessageAt),
    clientId === undefined ? undefined : eq(cnvConversations.clientId, clientId),
    botId === undefined ? undefined : eq(cnvConversations.botId, botId),
    appearanceId === undefined ? undefined : eq(cnvConversations.appearanceId, appearanceId),
    from === undefined ? undefined : gte(cnvConversations.lastMessageAt, parseBound(from, false) as Date),
    to === undefined ? undefined : lt(cnvConversations.lastMessageAt, parseBound(to, true) as Date),
  );
  // Decoded before the query, so a bad cursor is InvalidCursorError and not a store error.
  const after = afterCursor(cnvConversations.lastMessageAt, cnvConversations.id, cursor, clientId ?? "", isUuid);
  const db = getDb();
  const [rows, [totalRow]] = await guarded(() =>
    Promise.all([
      db
        .select({ ...summaryColumns, cursorAt: cursorAt(cnvConversations.lastMessageAt) })
        .from(cnvConversations)
        .where(and(filter, after))
        .orderBy(desc(cnvConversations.lastMessageAt), desc(cnvConversations.id))
        .limit(limit + 1),
      db.select({ total: count() }).from(cnvConversations).where(filter),
    ]),
  );
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...row }) => summaryOf(row), clientId ?? "");
}

const ownedBy = (scope: Scope, id: string): SQL | undefined =>
  and(eq(cnvConversations.id, id), scope.kind === "client" ? eq(cnvConversations.clientId, scope.clientId) : undefined);

/**
 * One conversation with its messages, oldest first, at most the most recent
 * 1000 (`truncated` says whether older ones exist). Null for a malformed id, an
 * unknown one, another client's, or a conversation without messages: all get
 * the same answer. The admin sees every client's.
 */
export async function transcript(scope: Scope, conversationId: string): Promise<ConversationTranscript | null> {
  if (!isUuid(conversationId)) return null;
  const db = getDb();
  return guarded(async () => {
    const [row] = await db
      .select(summaryColumns)
      .from(cnvConversations)
      .where(and(ownedBy(scope, conversationId), isNotNull(cnvConversations.lastMessageAt)));
    if (!row) return null;
    const newest = await db
      .select({ id: cnvMessages.id, role: cnvMessages.role, text: cnvMessages.text, at: cnvMessages.at, complete: cnvMessages.complete })
      .from(cnvMessages)
      .where(eq(cnvMessages.conversationId, conversationId))
      .orderBy(desc(cnvMessages.id))
      .limit(MAX_TRANSCRIPT_MESSAGES + 1);
    return {
      conversation: summaryOf(row),
      messages: newest.slice(0, MAX_TRANSCRIPT_MESSAGES).toReversed(),
      truncated: newest.length > MAX_TRANSCRIPT_MESSAGES,
    };
  });
}

/**
 * Deletes a conversation and its messages, and records who did it. A client
 * user can delete its own client's conversations; a malformed, unknown or
 * another client's id is NotFoundError. A turn still streaming into it fails
 * its assistant write with ConversationsStoreError (FK, 23503): expected.
 */
export async function deleteConversation(scope: Scope, conversationId: string): Promise<void> {
  if (!isUuid(conversationId)) throw new NotFoundError();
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