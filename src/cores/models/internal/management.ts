import { z } from "zod";

import { getEnv } from "@/platform/config/env";

import { boundedCost, boundedCount, boundedName } from "./calls";
import { baseUrl } from "./transport";

/**
 * A call to OpenRouter's management API failed. `code` is safe to log, store and show: `http_<status>`,
 * `timeout`, `network`, `invalid_response` or `management_key_missing`. The message is the code alone:
 * neither a key nor a response body ever reaches an error (MDL-D13).
 */
export class ManagementError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ManagementError";
  }
}

/** Failures worth another attempt: the network, a slow or overloaded service. The rest will not improve by waiting. */
export const isRetryable = (code: string): boolean =>
  code === "timeout" || code === "network" || code === "invalid_response" || code === "http_408" || code === "http_429" || /^http_5\d\d$/.test(code);

const TIMEOUT_MS = 10_000;

/** The management key from the environment, or a `management_key_missing` error. */
export function managementKey(): string {
  const key = getEnv().OPENROUTER_MANAGEMENT_KEY;
  if (!key) throw new ManagementError("management_key_missing");
  return key;
}

interface Call {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  /** The key that authenticates this call: the management key, or the client key a `GET /key` checks. */
  bearer: string;
  body?: unknown;
}

/**
 * One JSON request to the management API. The key goes in the header, so a redirect is an error and
 * the request has a deadline. A non-2xx answer is a `http_<status>` error whose body is never read;
 * a 2xx whose body is not JSON, or does not fit `schema`, is `invalid_response`.
 */
async function call<T>({ method, path, bearer, body }: Call, schema: z.ZodType<T>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ManagementError(error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "network");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new ManagementError(`http_${response.status}`);
  }
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new ManagementError("invalid_response");
  return parsed.data;
}

// Ids end up in a column and in a URL: only a conservative alphabet is accepted.
// Not only dots: `..` in a path would walk out of it.
const safeId = z.string().regex(/^(?!\.+$)[A-Za-z0-9_.-]{1,128}$/);
const workspaceSchema = z.object({ data: z.object({ id: safeId }) });
const keySchema = z.string().regex(/^[^\s\p{Cc}]{8,512}$/u);
const createdKeySchema = z.object({
  data: z.object({ hash: safeId, label: z.unknown().optional() }),
  key: keySchema,
});
const keyInfoSchema = z.object({
  data: z.object({
    label: z.unknown().optional(),
    is_management_key: z.boolean().optional(),
    is_provisioning_key: z.boolean().optional(),
    workspace_id: z.unknown().optional(),
  }),
});
const anySchema = z.unknown();

/** The id of the workspace with this slug, or null when there is none. */
export async function findWorkspace(slug: string): Promise<string | null> {
  try {
    return (await call({ method: "GET", path: `/workspaces/${encodeURIComponent(slug)}`, bearer: managementKey() }, workspaceSchema)).data.id;
  } catch (error) {
    if (error instanceof ManagementError && error.code === "http_404") return null;
    throw error;
  }
}

export async function createWorkspace(slug: string): Promise<string> {
  // The name is the slug: the client's name stays out of OpenRouter beyond what the slug already says.
  return (await call({ method: "POST", path: "/workspaces", bearer: managementKey(), body: { name: slug, slug } }, workspaceSchema)).data.id;
}

export interface CreatedKey {
  /** The key in clear, returned by OpenRouter only once. */
  key: string;
  hash: string;
  label: string | null;
}

/**
 * A key's label as OpenRouter returns it is obfuscated (`sk-or-v1-abc...xyz`). One that holds the key, or its
 * first 16 characters, is not: it is dropped (null) rather than stored or shown.
 */
export function safeLabel(label: unknown, key: string): string | null {
  const bounded = boundedName(label);
  if (bounded === null) return null;
  return bounded.includes(key) || bounded.includes(key.slice(0, 16)) ? null : bounded;
}

/**
 * A key without credit limit (decision 0013) in the workspace. If OpenRouter answered 2xx with a hash but
 * the rest is not what we expect, the key exists and nobody holds it: it is deleted by its hash (best
 * effort) before failing with `invalid_response`. A timeout or a lost connection after OpenRouter created
 * the key leaves no hash to delete, so it can still leave an orphan (MDL-D13).
 */
export async function createKey(name: string, workspaceId: string): Promise<CreatedKey> {
  const raw = await call({ method: "POST", path: "/keys", bearer: managementKey(), body: { name, workspace_id: workspaceId, limit: null } }, anySchema);
  const created = createdKeySchema.safeParse(raw);
  if (!created.success) {
    const hash = z.object({ data: z.object({ hash: safeId }) }).safeParse(raw);
    if (hash.success) await deleteKey(hash.data.data.hash).catch(() => undefined);
    throw new ManagementError("invalid_response");
  }
  return { key: created.data.key, hash: created.data.data.hash, label: safeLabel(created.data.data.label, created.data.key) };
}

export async function setKeyDisabled(hash: string, disabled: boolean): Promise<void> {
  await call({ method: "PATCH", path: `/keys/${encodeURIComponent(hash)}`, bearer: managementKey(), body: { disabled } }, anySchema);
}

export async function deleteKey(hash: string): Promise<void> {
  await call({ method: "DELETE", path: `/keys/${encodeURIComponent(hash)}`, bearer: managementKey() }, anySchema);
}

export interface KeyInfo {
  label: string | null;
  isManagement: boolean;
  workspaceId: string | null;
}

/** What OpenRouter says about the key that authenticates the call (`GET /key`); spends no credit. */
export async function inspectKey(key: string): Promise<KeyInfo> {
  const { data } = await call({ method: "GET", path: "/key", bearer: key }, keyInfoSchema);
  const workspace = safeId.safeParse(data.workspace_id);
  return {
    label: safeLabel(data.label, key),
    isManagement: data.is_management_key === true || data.is_provisioning_key === true,
    workspaceId: workspace.success ? workspace.data : null,
  };
}

/** A value kept as the column bounds allow (see calls.ts); one that does not fit fails the whole answer. */
const bounded = <T>(parse: (value: unknown) => T | null) =>
  z.unknown().transform((value, context): T => {
    const parsed = parse(value);
    if (parsed !== null) return parsed;
    context.addIssue({ code: "custom" });
    return z.NEVER;
  });

const activitySchema = z.object({
  data: z.array(
    z.object({
      // Documented as `YYYY-MM-DD`; the same day with a time after it is accepted too.
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/),
      model: bounded(boundedName),
      usage: bounded(boundedCost),
      requests: bounded(boundedCount),
      prompt_tokens: bounded(boundedCount),
      completion_tokens: bounded(boundedCount),
    }),
  ),
});

/** One model on one endpoint, as `/activity` reports it; the cost is decimal text. */
export interface ActivityRow {
  model: string;
  usageUsd: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

/**
 * What a key spent on a complete UTC day of the last 30 (`GET /activity`, management key): a row per model and
 * endpoint, which the caller adds up by model. A row of another day is not an answer to this question.
 */
export async function fetchActivity(keyHash: string, day: string): Promise<ActivityRow[]> {
  const query = new URLSearchParams({ date: day, api_key_hash: keyHash });
  const { data } = await call({ method: "GET", path: `/activity?${query}`, bearer: managementKey() }, activitySchema);
  if (data.some((row) => row.date.slice(0, 10) !== day)) throw new ManagementError("invalid_response");
  return data.map((row) => ({ model: row.model, usageUsd: row.usage, requests: row.requests, promptTokens: row.prompt_tokens, completionTokens: row.completion_tokens }));
}

const keyUsageSchema = z.object({ data: z.object({ usage: bounded(boundedCost), usage_daily: bounded(boundedCost) }) });

/** What the key itself has spent, in total and on the current UTC day (`GET /key`), as decimal text. */
export async function keyUsage(key: string): Promise<{ usageUsd: string; usageDailyUsd: string }> {
  const { data } = await call({ method: "GET", path: "/key", bearer: key }, keyUsageSchema);
  return { usageUsd: data.usage, usageDailyUsd: data.usage_daily };
}
