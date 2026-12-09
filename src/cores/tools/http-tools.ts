import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z, type ZodError } from "zod";

import { internalHosts } from "@/cores/instance";
import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";
import { headersInputSchema, OutboundError, toStoredHeaders, validateTargetUrl, viewHeaders, type HeaderInput } from "@/platform/outbound";

import { headerAad, previewOf, sendWebhook, wasSent } from "./internal/call";
import { CONTEXT_SOURCES, type HttpToolConfig, type TestToolResult, type ToolSummary } from "./internal/contract";
import { inputToZod, isPropertyName, normalizeInputSchema, readableSchema } from "./internal/input-schema";
import { NAME_PATTERN, RESERVED_NAMES, TOOL_LIMITS } from "./internal/limits";
import { contextValues, lockBot, visibleBot } from "./internal/store";
import { tolHttpTools } from "./schema";

type ToolRow = typeof tolHttpTools.$inferSelect;

export interface HttpToolInput {
  /** Absent creates the tool; the id of a tool of this bot updates it. */
  id?: string;
  /** What the model calls it: `^[a-z][a-z0-9_]{0,47}$`, unique among the bot's tools, not a built-in's name. */
  name: string;
  /** What the model reads to decide when to use it (1 to 2,000 characters). */
  description: string;
  url: string;
  method: "POST" | "GET";
  /** A secret sent without a value keeps the stored one, unless the URL's scheme, host or port changed (then `secrets_reentry_required`). */
  headers: HeaderInput[];
  /** The admin's JSON Schema, as text: normalized on save (TOL-D3). */
  inputSchema: string;
  /** At most 4 keys, each to `conversation_id`, `language`, `bot_id` or `appearance_id`. */
  contextFields: Record<string, (typeof CONTEXT_SOURCES)[number]>;
  /** 1,000 to 20,000; 10,000 when absent. */
  timeoutMs?: number;
  personalData: boolean;
  /** Names of input properties whose value the call log keeps. */
  recordFields: string[];
  enabled: boolean;
}

const upsertSchema = z.strictObject({
  id: z.string().optional(),
  name: z.string().trim().min(1, "required").regex(NAME_PATTERN, "invalid"),
  description: z
    .string()
    .trim()
    .min(1, "required")
    .max(TOOL_LIMITS.descriptionMax, "too_long")
    // jsonb refuses a NUL and a lone surrogate.
    .refine((text) => text.isWellFormed() && !text.includes("\0"), "invalid"),
  url: z.string().trim().min(1, "required").max(TOOL_LIMITS.urlMax, "too_long"),
  method: z.enum(["POST", "GET"]),
  headers: headersInputSchema,
  inputSchema: z.string(),
  contextFields: z
    .record(z.string().refine(isPropertyName, "invalid"), z.enum(CONTEXT_SOURCES))
    .refine((fields) => Object.keys(fields).length <= TOOL_LIMITS.maxContextFields, "too_many"),
  timeoutMs: z.number().int().min(TOOL_LIMITS.timeoutMs.min, "invalid").max(TOOL_LIMITS.timeoutMs.max, "invalid").optional(),
  personalData: z.boolean(),
  recordFields: z.array(z.string()).max(TOOL_LIMITS.maxProperties, "too_many"),
  enabled: z.boolean(),
});

const subject = (toolId: string, clientId: string) => ({ type: "tool", id: toolId, clientId });

/** Runs a check and keeps its field errors instead of throwing them, so one save reports every field that is wrong. */
function attempt<T>(errors: Record<string, string>, check: () => T): T | undefined {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof InvalidInputError)) throw error;
    Object.assign(errors, error.fields);
    return undefined;
  }
}

function checkUrl(url: string, hosts: readonly string[]): string {
  try {
    return validateTargetUrl(url, hosts).href;
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    throw new InvalidInputError({ url: error.code === "blocked_address" ? "blocked_address" : "invalid" });
  }
}

/** Scheme, host and port: what a secret is tied to (TOL-D6). */
const originOf = (url: string) => new URL(url).origin;

/**
 * Creates or updates a webhook tool of a bot. The URL is checked against the SSRF policy and the instance's
 * internal hosts, the input schema is normalized (TOL-D3), and the name, the active limit and the headers
 * are checked under the bot's lock. A secret header's value is encrypted and never read back; if the URL's
 * scheme, host or port changes, the stored secrets are dropped and each must be typed again
 * (`headers.<i>.value: secrets_reentry_required`). Saving without a change writes nothing. Returns the tool's id.
 * Admin only.
 */
export async function upsertHttpTool(scope: Scope, botId: string, input: HttpToolInput): Promise<{ id: string }> {
  assertAdmin(scope);
  const wanted = parseInput(upsertSchema, input);
  const { clientId } = await visibleBot(scope, botId);
  const errors: Record<string, string> = {};
  if (RESERVED_NAMES.includes(wanted.name)) errors.name = "reserved";
  const schema = attempt(errors, () => normalizeInputSchema(wanted.inputSchema));
  if (schema) {
    const properties = Object.keys(schema.properties);
    if (new Set(wanted.recordFields).size !== wanted.recordFields.length || wanted.recordFields.some((name) => !properties.includes(name))) {
      errors.recordFields = "invalid";
    }
  }
  const hosts = await internalHosts();
  const url = attempt(errors, () => checkUrl(wanted.url, hosts));
  if (wanted.id !== undefined && !isUuid(wanted.id)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    let existing: ToolRow | undefined;
    if (wanted.id !== undefined) {
      [existing] = await tx.select().from(tolHttpTools).where(and(eq(tolHttpTools.id, wanted.id), eq(tolHttpTools.botId, botId))).for("update");
      if (!existing) throw new NotFoundError();
    }
    const toolId = existing?.id ?? randomUUID();
    const sameName = await tx
      .select({ id: tolHttpTools.id })
      .from(tolHttpTools)
      .where(and(eq(tolHttpTools.botId, botId), eq(tolHttpTools.name, wanted.name), ne(tolHttpTools.id, toolId)));
    if (sameName.length > 0) errors.name = "duplicate";
    if (wanted.enabled) {
      const [active] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(tolHttpTools)
        .where(and(eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true), ne(tolHttpTools.id, toolId)));
      if ((active?.total ?? 0) >= TOOL_LIMITS.maxActive) errors.enabled = "too_many_active";
    }
    // A secret never reaches a host other than the one it was stored for: a new origin drops what was stored.
    const moved = existing !== undefined && url !== undefined && originOf(existing.url) !== originOf(url);
    const headers = attempt(errors, () =>
      toStoredHeaders(wanted.headers, moved ? [] : (existing?.headers ?? []), headerAad(toolId), moved ? "secrets_reentry_required" : "required"),
    );
    if (Object.keys(errors).length > 0 || !schema || url === undefined || !headers) throw new InvalidInputError(errors);

    const next = {
      name: wanted.name,
      description: wanted.description,
      url,
      method: wanted.method,
      headers,
      inputSchema: schema,
      contextFields: wanted.contextFields,
      timeoutMs: wanted.timeoutMs ?? TOOL_LIMITS.timeoutMs.default,
      personalData: wanted.personalData,
      recordFields: wanted.recordFields,
      enabled: wanted.enabled,
    };
    if (!existing) {
      await tx.insert(tolHttpTools).values({ id: toolId, botId, clientId, ...next, createdBy: scope.userId, updatedBy: scope.userId });
      await record(actorOf(scope), subject(toolId, clientId), { action: "tools.create_http_tool", fields: [] }, tx);
      return { id: toolId };
    }
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((field) => !isDeepStrictEqual(next[field], existing[field]));
    if (changed.length === 0) return { id: toolId };
    await tx.update(tolHttpTools).set({ ...next, updatedBy: scope.userId, updatedAt: new Date() }).where(eq(tolHttpTools.id, toolId));
    await record(actorOf(scope), subject(toolId, clientId), { action: "tools.update_http_tool", fields: changed }, tx);
    return { id: toolId };
  });
}

/** The row of a tool the scope may see; a malformed id, an unknown one and one of a bot it cannot see are all NotFoundError. */
async function loadTool(scope: AdminScope, id: string): Promise<ToolRow> {
  if (!isUuid(id)) throw new NotFoundError();
  const [tool] = await getDb().select().from(tolHttpTools).where(eq(tolHttpTools.id, id));
  if (!tool) throw new NotFoundError();
  await visibleBot(scope, tool.botId);
  return tool;
}

/** Deletes a tool for good. Admin only. */
export async function deleteHttpTool(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  const tool = await loadTool(scope, id);
  await getDb().transaction(async (tx) => {
    const deleted = await tx.delete(tolHttpTools).where(eq(tolHttpTools.id, tool.id)).returning({ id: tolHttpTools.id });
    if (deleted.length === 0) return;
    await record(actorOf(scope), subject(tool.id, tool.clientId), { action: "tools.delete_http_tool", fields: [] }, tx);
  });
}

/** A bot's tools, oldest first, for the list in the Agent tab. Admin only. */
export async function listTools(scope: Scope, botId: string): Promise<ToolSummary[]> {
  assertAdmin(scope);
  await visibleBot(scope, botId);
  const rows = await getDb().select().from(tolHttpTools).where(eq(tolHttpTools.botId, botId)).orderBy(asc(tolHttpTools.createdAt), asc(tolHttpTools.id));
  return rows.map((row) => ({
    kind: "http",
    id: row.id,
    name: row.name,
    description: row.description,
    method: row.method,
    host: new URL(row.url).host,
    enabled: row.enabled,
    lastErrorCode: row.lastErrorCode,
    lastErrorAt: row.lastErrorAt,
    updatedAt: row.updatedAt,
  }));
}

/** A webhook tool for the editor. Secret headers are only `configured`: neither their value nor their ciphertext is read out. Admin only. */
export async function getHttpTool(scope: Scope, id: string): Promise<HttpToolConfig> {
  assertAdmin(scope);
  const row = await loadTool(scope, id);
  return {
    id: row.id,
    botId: row.botId,
    name: row.name,
    description: row.description,
    url: row.url,
    method: row.method,
    headers: viewHeaders(row.headers),
    inputSchema: readableSchema(row.inputSchema),
    contextFields: row.contextFields,
    timeoutMs: row.timeoutMs,
    personalData: row.personalData,
    recordFields: row.recordFields,
    enabled: row.enabled,
    lastErrorCode: row.lastErrorCode,
    lastErrorAt: row.lastErrorAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Where a Zod issue is, and a code: the property to Zod's own issue code, or `required` when it is missing. */
function issuesOf(error: ZodError, input: unknown): Record<string, string> {
  const issues: Record<string, string> = {};
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) issues[key] ??= "unknown";
      continue;
    }
    const [first] = issue.path;
    const present = typeof input === "object" && input !== null && typeof first === "string" && Object.hasOwn(input, first);
    issues[issue.path.join(".") || "input"] ??= issue.path.length === 1 && !present ? "required" : issue.code;
  }
  return issues;
}

/**
 * Calls the saved webhook for real, even if the tool is off, with the input the admin typed (checked against
 * the saved schema), placeholder context (nil conversation and appearance, language `en`, the real bot) and
 * `Idempotency-Key: test:<uuid>`. The answer is the status or a code, the duration and the first 4 KB of the
 * response as text, whatever the status: only the admin sees it, and they wrote the destination. It touches
 * neither the tool's last error nor events; each test that reached the target is audited (`tools.test_http_tool`).
 * Input that does not fit the schema sends nothing: `{ ok: false, code: "invalid_input", issues }`. Admin only.
 */
export async function testHttpTool(scope: Scope, id: string, input: unknown): Promise<TestToolResult> {
  assertAdmin(scope);
  const tool = await loadTool(scope, id);
  const parsed = inputToZod(tool.inputSchema).safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input", durationMs: 0, issues: issuesOf(parsed.error, input) };
  const values = { ...parsed.data, ...contextValues(tool.contextFields, tool.botId, "test") };
  const outcome = await sendWebhook(tool, values, `test:${randomUUID()}`, await internalHosts());
  if (wasSent(outcome)) await record(actorOf(scope), subject(tool.id, tool.clientId), { action: "tools.test_http_tool", fields: [] });
  return {
    ok: outcome.ok,
    ...(outcome.ok ? { status: outcome.status } : { code: outcome.code, ...(outcome.status !== undefined && { status: outcome.status }) }),
    durationMs: outcome.durationMs,
    ...(outcome.body !== undefined && { preview: previewOf(outcome.body) }),
  };
}
