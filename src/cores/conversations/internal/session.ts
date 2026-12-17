import { createHash, randomBytes } from "node:crypto";

import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db, type Executor } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { idSchema, parseRecord } from "@/platform/events/codes";

import { cnvConversations } from "../schema";
import { clientIdSchema } from "./rules";
import { guarded } from "./errors";

// 32 random bytes in base64url, unpadded.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A BCP 47-style language tag such as `es` or `en-GB`. */
export const languageSchema = z
  .string()
  .max(35)
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/, "must be a language tag");

const openSchema = z.strictObject({
  clientId: clientIdSchema,
  botId: idSchema,
  appearanceId: idSchema,
  language: languageSchema,
  test: z.boolean().default(false),
  /** Session lifetime in hours (CNV-D2): 24 by default, 720 for an appearance with conversation persistence. */
  ttlHours: z.number().int().min(1).max(744).default(24),
});

const authenticateSchema = z.strictObject({
  token: z.string().regex(TOKEN),
  appearanceId: idSchema.optional(),
  botId: idSchema.optional(),
});

export interface OpenedSession {
  /** Opaque; it is never stored, only its hash. Hand it to the widget and forget it. */
  token: string;
  expiresAt: Date;
  conversationId: string;
}

export interface SessionInfo {
  conversationId: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  language: string;
  expiresAt: Date;
  /** Opened from the panel's «Probar» view (CNV-D18): only a signed-in panel request may use it. */
  test: boolean;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * True when the conversation exists, and it then keeps existing until `tx` ends: the row is locked
 * `FOR KEY SHARE`, which every delete of it (the panel's, an erasure's, the purge's, which skips it)
 * waits for, and which does not hold up the messages or the updates of a live turn (CNV-D16). One that
 * is being deleted is waited for and answers false. A channel for a higher core that writes a row
 * about a conversation in its own transaction; no scope, so the id must come from the session.
 */
export async function holdConversation(tx: Executor, conversationId: string): Promise<boolean> {
  if (!isUuid(conversationId)) return false;
  const rows = await guarded(() =>
    tx.select({ id: cnvConversations.id }).from(cnvConversations).where(eq(cnvConversations.id, conversationId)).for("key share"),
  );
  return rows.length > 0;
}

/**
 * Opens a widget session and its conversation, valid for 24 hours from now by default
 * (not sliding); an appearance with conversation persistence asks for 30 days (CNV-D2, APP-D18).
 * Call it only when the visitor opens the chat: nothing is created before that (the widget API
 * route enforces it). `test` marks the conversation of the panel's «Probar» view (CNV-D18).
 */
export async function openSession(
  input: { clientId: string; botId: string; appearanceId: string; language: string; test?: boolean; ttlHours?: number },
  db?: Db,
): Promise<OpenedSession> {
  const { ttlHours, ...session } = parseRecord(openSchema, input, "session");
  const token = randomBytes(32).toString("base64url");
  const [row] = await guarded(() =>
    (db ?? getDb())
      .insert(cnvConversations)
      .values({ ...session, tokenHash: hashToken(token), expiresAt: sql`now() + make_interval(hours => ${ttlHours}::int)` })
      .returning({ conversationId: cnvConversations.id, expiresAt: cnvConversations.expiresAt }),
  );
  if (!row) throw new Error("Session insert returned no row");
  return { token, ...row };
}

/**
 * The session a token opens, or null. Malformed, unknown and expired tokens,
 * and tokens of another appearance or bot than the ones given, all get the
 * same null, so a caller cannot tell them apart. A malformed token never
 * reaches the database.
 *
 * The turn and history routes only have the token, so they MUST call this
 * first, then authorize the request's Origin against `session.appearanceId`
 * and require the appearance's current bot to be `session.botId`, answering
 * the same 401 as for an invalid token otherwise. That is what keeps a token
 * from working for another appearance or bot (CNV-D2).
 */
export async function authenticate(
  input: { token: string; appearanceId?: string; botId?: string },
  db?: Db,
): Promise<SessionInfo | null> {
  const parsed = authenticateSchema.safeParse(input);
  if (!parsed.success) return null;
  const { token, appearanceId, botId } = parsed.data;
  const [row] = await guarded(() =>
    (db ?? getDb())
      .select({
        conversationId: cnvConversations.id,
        clientId: cnvConversations.clientId,
        botId: cnvConversations.botId,
        appearanceId: cnvConversations.appearanceId,
        language: cnvConversations.language,
        expiresAt: cnvConversations.expiresAt,
        test: cnvConversations.test,
      })
      .from(cnvConversations)
      .where(
        and(
          eq(cnvConversations.tokenHash, hashToken(token)),
          gt(cnvConversations.expiresAt, sql`now()`),
          appearanceId === undefined ? undefined : eq(cnvConversations.appearanceId, appearanceId),
          botId === undefined ? undefined : eq(cnvConversations.botId, botId),
        ),
      )
      .limit(1),
  );
  return row ?? null;
}