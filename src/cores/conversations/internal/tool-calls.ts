import { z } from "zod";

import { getDb, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { cnvToolCalls, TOOL_STATUSES } from "../schema";
import { guarded } from "./errors";
import { MAX_TOOL_INPUT_LENGTH } from "./rules";

const INT4_MAX = 2_147_483_647;

// jsonb refuses U+0000 and a surrogate that has no pair. JSON.stringify writes the first as \u0000 and a
// lone surrogate as \udXXX (a valid pair stays as characters), so any such escape that is not itself
// escaped (an odd run of backslashes) would fail the insert with a database error.
const UNSTORABLE_ESCAPE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/i;

/** Accepts what JSON.stringify turns into text of at most 4000 characters that jsonb can store. */
function storableInput(value: unknown, context: z.RefinementCtx): void {
  if (value === null) return;
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    // A cycle or a BigInt.
  }
  if (json === undefined) context.addIssue({ code: "custom", message: "must be JSON" });
  else if (json.length > MAX_TOOL_INPUT_LENGTH) context.addIssue({ code: "custom", message: `must be at most ${MAX_TOOL_INPUT_LENGTH} characters of JSON` });
  else if (UNSTORABLE_ESCAPE.test(json)) context.addIssue({ code: "custom", message: "must not hold U+0000 or a lone surrogate" });
}

const toolCallSchema = z
  .strictObject({
    conversationId: z.uuid(),
    turnId: z.uuid(),
    name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "must be a tool name"),
    status: z.enum(TOOL_STATUSES),
    code: z
      .string()
      .regex(/^[a-z0-9_.-]{1,64}$/, "must be a safe code")
      .nullish(),
    durationMs: z.int().min(0).max(INT4_MAX),
    input: z.unknown().superRefine(storableInput).optional(),
    resultCount: z.int().min(0).max(INT4_MAX).nullish(),
  })
  .refine((call) => (call.status === "error") === (call.code != null), { path: ["code"], message: "is required for an error and absent for ok" });

/**
 * Records one tool call of a turn, in its own short write on the pool, never in
 * a transaction (CNV-D10). `input` is already redacted by the caller: this core
 * stores it as is, up to 4000 characters of JSON, and never the tool's output.
 * Does not touch last_message_at. Throws the validation error of the core for
 * an invalid call and ConversationsStoreError if the write fails (23503 when
 * the conversation no longer exists).
 */
export async function recordToolCall(
  input: {
    conversationId: string;
    turnId: string;
    name: string;
    status: "ok" | "error";
    code?: string | null;
    durationMs: number;
    input?: unknown;
    resultCount?: number | null;
  },
  db?: Db,
): Promise<void> {
  const call = parseRecord(toolCallSchema, input, "tool call");
  await guarded(() =>
    (db ?? getDb()).insert(cnvToolCalls).values({
      conversationId: call.conversationId,
      turnId: call.turnId,
      name: call.name,
      status: call.status,
      code: call.code ?? null,
      durationMs: call.durationMs,
      input: call.input ?? null,
      resultCount: call.resultCount ?? null,
    }),
  );
}
