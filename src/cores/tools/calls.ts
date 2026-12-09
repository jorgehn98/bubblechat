import { and, asc, eq, isNotNull } from "drizzle-orm";

import { internalHosts } from "@/cores/instance";
import { getDb, safeErrorCode } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";

import { dataOf, sendWebhook, type WebhookOutcome } from "./internal/call";
import { httpKey, type ToolCallContext, type ToolCallResult, type ToolDefinition } from "./internal/contract";
import { inputToZod } from "./internal/input-schema";
import { SLOW_CALL_MS } from "./internal/limits";
import { contextValues, logIds, quietly, validContext } from "./internal/store";
import { tolHttpTools } from "./schema";

export interface CallToolInput {
  botId: string;
  /** `http:<toolId>`, as `toolset` gave it. */
  key: string;
  input: unknown;
  context: ToolCallContext;
  /**
   * Checked before the request leaves. It is not passed on to `outbound.request` (which accepts one), so a call
   * already in flight is not cut: it ends at the tool's own `timeoutMs` (TOL-D8).
   */
  signal?: AbortSignal;
}

const notFound = { ok: false, code: "not_found" } as const;

/**
 * The bot's enabled tools as `agent` offers them to the model: the key, the name and description the admin
 * wrote, the Zod that validates the input, and the limits of the call. Never a URL, a header or a secret.
 * Read by bot id, with no scope: `agent` calls it for the visitor's turn. A malformed id has none.
 */
export async function toolset(botId: string): Promise<ToolDefinition[]> {
  if (!isUuid(botId)) return [];
  const rows = await getDb()
    .select()
    .from(tolHttpTools)
    .where(and(eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true)))
    .orderBy(asc(tolHttpTools.createdAt), asc(tolHttpTools.id));
  return rows.flatMap((row): ToolDefinition[] => {
    try {
      return [
        {
          key: httpKey(row.id),
          kind: "http",
          name: row.name,
          description: row.description,
          inputSchema: { zod: inputToZod(row.inputSchema) },
          timeoutMs: row.timeoutMs,
          personalData: row.personalData,
          recordFields: row.recordFields,
        },
      ];
    } catch (error) {
      // A row written around the commands, with a schema that cannot be converted: the bot's other tools still go.
      console.error(`Tool skipped, its schema cannot be read (${logIds(row.id, botId)}): ${safeErrorCode(error)}`);
      return [];
    }
  });
}

/** What a call leaves behind: the tool's last error (set on a failure, cleared by the next success) and its events. Never throws. */
async function settle(tool: typeof tolHttpTools.$inferSelect, outcome: WebhookOutcome): Promise<void> {
  const ids = logIds(tool.id, tool.botId);
  const base = { clientId: tool.clientId, subjectType: "tool", subjectId: tool.id } as const;
  if (outcome.ok) {
    // Only a tool that has an error to clear is written.
    await quietly(
      () =>
        getDb()
          .update(tolHttpTools)
          .set({ lastErrorCode: null, lastErrorAt: null })
          .where(and(eq(tolHttpTools.id, tool.id), isNotNull(tolHttpTools.lastErrorCode))),
      "clear the last error of a tool",
      ids,
    );
  } else {
    await quietly(
      () => getDb().update(tolHttpTools).set({ lastErrorCode: outcome.code, lastErrorAt: new Date() }).where(eq(tolHttpTools.id, tool.id)),
      "set the last error of a tool",
      ids,
    );
    await quietly(
      () => recordEvent({ ...base, level: "warn", code: "tools.call_failed", data: { botId: tool.botId, code: outcome.code } }),
      "record tools.call_failed",
      ids,
    );
  }
  if (outcome.durationMs > SLOW_CALL_MS) {
    await quietly(
      () => recordEvent({ ...base, level: "warn", code: "tools.call_slow", data: { botId: tool.botId, durationMs: outcome.durationMs } }),
      "record tools.call_slow",
      ids,
    );
  }
}

async function run({ botId, key, input, context, signal }: CallToolInput): Promise<ToolCallResult> {
  const toolId = key.startsWith("http:") ? key.slice("http:".length) : "";
  if (!isUuid(toolId) || !isUuid(botId)) return notFound;
  // Its values go into a header, a body and a query: only short printable text is let through.
  if (!validContext(context)) return { ok: false, code: "invalid_input" };
  // The bot is part of the lookup: a key of another bot's tool is a tool that does not exist. Enabled is read now, not at toolset time.
  const [tool] = await getDb()
    .select()
    .from(tolHttpTools)
    .where(and(eq(tolHttpTools.id, toolId), eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true)));
  if (!tool) return notFound;
  if (signal?.aborted) return { ok: false, code: "aborted" };
  const parsed = inputToZod(tool.inputSchema).safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  const values = { ...parsed.data, ...contextValues(tool.contextFields, botId, context) };
  const outcome = await sendWebhook(tool, values, `${context.turnId}:${context.toolCallId}`, await internalHosts());
  await settle(tool, outcome);
  return outcome.ok ? { ok: true, data: dataOf(outcome.body) } : { ok: false, code: outcome.code };
}

/**
 * Runs a webhook tool for the model. It checks, now, that the key is an enabled tool of this very bot, and
 * validates the input against the saved schema. It never throws: any failure is `{ ok: false, code }`, where
 * the code is `not_found`, `aborted`, `invalid_input` (the input or the context do not fit), `http_<n>` (the body is dropped), an outbound code
 * (`timeout`, `network`, `blocked_address`, `response_too_large`, `redirect_refused`…),
 * `secret_unreadable` or `internal`. A 2xx answers the JSON that parses, or else the text. Neither the URL, the
 * headers, the input nor the response reach an event, the audit log or the logs.
 */
export async function callTool(input: CallToolInput): Promise<ToolCallResult> {
  try {
    return await run(input);
  } catch (error) {
    const toolId = typeof input.key === "string" && input.key.startsWith("http:") ? input.key.slice("http:".length) : "";
    console.error(`Tool call failed (${logIds(toolId, input.botId)}): ${safeErrorCode(error)}`);
    return { ok: false, code: "internal" };
  }
}
