import type { WebhookHeader } from "@/ui/templates/leads/lead-form";
import { TOOL_LIMITS, usableRemoteName, visibleText, type McpServerConfig, type McpServerInput, type McpToolEntry, type McpToolOptions, type TestMcpToolResult } from "@/cores/tools";
import { InvalidInputError } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { errorCodeText } from "@/ui/templates/leads/delivery";
import type { McpConnection, McpServerValues, McpToolRow } from "@/ui/templates/tools/McpServerTemplate";
import type { ToolTestResult } from "@/ui/templates/tools/ToolTestPanel";

import { describePathErrors, type ErrorTarget } from "../../../_errors";
import { callCodes, durationText, echoHeaders, headerValues, readHeaders, reentryRows, seconds, timeoutMsOf } from "../tools/_form";

/** The form's post, as the core takes it and as the form takes it back. */
export type PostedServer = { input: Omit<McpServerInput, "id">; timeoutSeconds: string };

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};
/** A checked control: the server form's switch posts `on`, the template's tool forms post `1`. */
const on = (formData: FormData, name: string): boolean => formData.get(name) === "on" || formData.get(name) === "1";

/** What the configuration form posted, as `upsertMcpServer` takes it (without the id, which the action binds). */
export function readServerForm(formData: FormData): PostedServer {
  const timeoutSeconds = text(formData, "timeoutSeconds") ?? "";
  return {
    input: {
      prefix: text(formData, "prefix") ?? "",
      url: text(formData, "url") ?? "",
      headers: readHeaders(formData),
      timeoutMs: timeoutMsOf(timeoutSeconds),
      enabled: on(formData, "enabled"),
    },
    timeoutSeconds,
  };
}

/** The form from a stored server; its secrets are only `configured`, so they come as saved ones with no value. */
export function valuesOf(server: McpServerConfig): McpServerValues<WebhookHeader> {
  return {
    prefix: server.prefix,
    url: server.url,
    headers: headerValues(server.headers),
    timeoutSeconds: seconds(server.timeoutMs),
    enabled: server.enabled,
  };
}

/** The form from what was posted, after a refusal: everything as typed except the secrets' values, which never come back. */
export function echoOf(posted: PostedServer, reentry: ReadonlySet<number>): McpServerValues<WebhookHeader> {
  const { input } = posted;
  return {
    prefix: input.prefix,
    url: input.url,
    headers: echoHeaders(input.headers, reentry),
    timeoutSeconds: posted.timeoutSeconds,
    enabled: input.enabled,
  };
}

/** A server that does not exist yet: off, with the default time. */
export const NEW_SERVER: McpServerValues<WebhookHeader> = {
  prefix: "",
  url: "",
  headers: [],
  timeoutSeconds: seconds(TOOL_LIMITS.timeoutMs.default),
  enabled: false,
};

/** The limits the form's texts and controls quote, from the constants the core enforces. */
export function serverLimits() {
  return {
    maxActive: String(TOOL_LIMITS.maxActive),
    timeoutMin: String(TOOL_LIMITS.timeoutMs.min / 1000),
    timeoutMax: String(TOOL_LIMITS.timeoutMs.max / 1000),
  };
}

/** Where a path of the core's refusal shows in the form, and the wording of `errors.fields` that applies. */
export function serverTarget(path: string): ErrorTarget | undefined {
  const [head, second, third] = path.split(".");
  switch (head) {
    case "url":
      return { key: "url", wording: "mcpUrl" };
    case "prefix":
      return { key: "prefix", wording: "mcpPrefix" };
    case "timeoutMs":
      return { key: "timeoutSeconds", wording: "toolTimeout" };
    case "enabled":
      return { key: "enabled", wording: "toolEnabled" };
    case "servers":
      return { key: "servers", wording: "mcpServers" };
    case "headers":
      if (second === undefined || third === undefined) return undefined;
      return third === "name" ? { key: `headers.${second}.name`, wording: "headerName" } : { key: `headers.${second}.value`, wording: "toolHeaderValue" };
    default:
      return undefined;
  }
}

export type ServerRefusal = {
  errors: Partial<Record<string, string>>;
  /** A refusal with no field to mark (the limit of servers, or a code the form does not place). */
  form?: string;
  /** The headers whose secret the host change dropped, by row. */
  reentry: Set<number>;
};

/** A core refusal in the form's terms; null when it is not one (the caller rethrows). */
export function describeServerRefusal(m: Messages, error: unknown): ServerRefusal | null {
  if (!(error instanceof InvalidInputError)) return null;
  const described = describePathErrors(m, error, serverTarget);
  if (described === null) return null;
  // The limit of servers is about the bot, not a field: it is the form's own message.
  const { servers, ...fields } = described.fields;
  return { errors: fields, form: servers ?? described.form, reentry: reentryRows(error.fields) };
}

/** The words of every code a listing or a call can end with: the outbound ones, the webhooks' and the servers' own. */
export const mcpCodes = (m: Messages) => ({ ...callCodes(m), ...m.tools.mcp.editor.codes });

/** One sentence for a code (`http_<n>`, `timeout`, `mcp_error`…); the code itself is shown beside it. */
export const mcpCodeText = (code: string, m: Messages): string => errorCodeText(code, mcpCodes(m));

/** What the last listing found and the last error, for the connection card. The switch of a server that is down is the agent's own: the core does not report it, so it is never `down` here. */
export function connectionOf(m: Messages, locale: Locale, server: McpServerConfig): McpConnection {
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const listed =
    server.refreshedAt === null || server.protocolVersion === null
      ? undefined
      : {
          protocol: server.protocolVersion,
          server: server.serverName === null ? new URL(server.url).host : [server.serverName, server.serverVersion].filter((part) => part !== null).join(" "),
          refreshedAt: when.format(server.refreshedAt),
          summary: fill(m.tools.mcp.list.toolsActive, { active: String(server.tools.filter((tool) => tool.enabled).length), total: String(server.tools.length) }),
        };
  if (server.lastErrorCode !== null) {
    const error = { code: server.lastErrorCode, text: mcpCodeText(server.lastErrorCode, m), at: server.lastErrorAt === null ? "" : when.format(server.lastErrorAt) };
    return { status: "failed", listed, error };
  }
  return listed === undefined ? { status: "never" } : { status: "connected", listed };
}

/** The most names of removed tools the page carries and shows: they come from a third party. */
const SHOWN_REMOVED = 10;
const REMOVED_NAME_MAX = 128;

/** The names a refresh removed, as the query the screen is shown again with: one `removed` each, so a name may hold any character. */
export const removedQuery = (names: readonly string[]): string => names.slice(0, SHOWN_REMOVED).map((name) => `removed=${encodeURIComponent(name)}`).join("&");

/**
 * The names in that query, as text the admin can trust to be what it says: the query is anyone's, so a name that the
 * core would not store as a tool's name (hidden or reordering characters, too long, empty) is dropped, repeats too, and
 * no more are shown than the page has room for.
 */
export function removedNames(param: string | string[] | undefined): string[] {
  const names = param === undefined ? [] : Array.isArray(param) ? param : [param];
  const usable = names
    .slice(0, SHOWN_REMOVED * 5)
    .map((name) => name.slice(0, REMOVED_NAME_MAX))
    .filter(usableRemoteName);
  return [...new Set(usable)].slice(0, SHOWN_REMOVED);
}

/** What a listing found, in numbers: all the tools now, and the ones it added, changed and removed. */
export type ListedCounts = { total: number; added: number; changed: number; removed: number };

/** The query a listing's counts travel in: `counts=<total>.<added>.<changed>.<removed>`. */
export const countsQuery = ({ total, added, changed, removed }: ListedCounts): string => `counts=${[total, added, changed, removed].join(".")}`;

/** The counts in that query; null unless it is four whole numbers. */
export function listedCounts(param: string | undefined): ListedCounts | null {
  const found = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(param ?? "");
  return found === null ? null : { total: Number(found[1]), added: Number(found[2]), changed: Number(found[3]), removed: Number(found[4]) };
}

/** Whether a query value is a code the panel has words for (a listing's failure), or an HTTP status. It comes from a URL. */
export function isRefreshCode(m: Messages, value: string | undefined): value is string {
  if (value === undefined) return false;
  if (/^http_\d{3}$/.test(value)) return true;
  // `http` and `other` are the templates of the table, not codes.
  return value !== "http" && value !== "other" && Object.hasOwn(mcpCodes(m), value);
}

/** A test's answer as the panel shows it, already worded. */
export function testViewOf(m: Messages, locale: Locale, result: TestMcpToolResult): ToolTestResult {
  return {
    ok: result.ok,
    isError: "isError" in result && result.isError === true ? true : undefined,
    code: result.code,
    codeText: result.code === undefined ? undefined : mcpCodeText(result.code, m),
    duration: durationText(locale, result.durationMs),
    // The result is text a third party wrote: what the admin reads must not be something other than what is there.
    preview: "preview" in result && result.preview !== undefined ? visibleText(result.preview) : undefined,
  };
}

/** The declared properties of a tool's schema, as the schema holds them. */
function declaredProperties(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = schema["properties"];
  return typeof properties === "object" && properties !== null && !Array.isArray(properties) ? (properties as Record<string, unknown>) : {};
}

/** The first top-level properties of a tool's schema: the ones the log may keep (the core's limit). */
function topLevelProperties(schema: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(declaredProperties(schema)).slice(0, TOOL_LIMITS.maxProperties);
}

/**
 * The properties of the test's example: every required key (the core refuses a call without them, however many there
 * are) and then the others in the schema's order, up to the most properties a schema is read for.
 */
function exampleProperties(schema: Record<string, unknown>): Array<[string, unknown]> {
  const declared = declaredProperties(schema);
  const required = Array.isArray(schema["required"]) ? [...new Set(schema["required"].filter((key): key is string => typeof key === "string"))] : [];
  const others = Object.entries(declared).filter(([name]) => !required.includes(name));
  return [...required.map((name): [string, unknown] => [name, declared[name]]), ...others.slice(0, Math.max(0, TOOL_LIMITS.maxProperties - required.length))];
}

/** An empty value of a property's declared type, which the server will probably refuse but shows the shape. */
function emptyValue(property: unknown): unknown {
  const declared = typeof property === "object" && property !== null ? (property as { type?: unknown }).type : undefined;
  const type = Array.isArray(declared) ? declared.find((kind) => kind !== "null") : declared;
  switch (type) {
    case "boolean":
      return false;
    case "number":
    case "integer":
      return 0;
    case "array":
      return [];
    case "object":
      return {};
    default:
      return "";
  }
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/**
 * The cached tools as the template takes them. Every tool carries its whole input schema (what the model reads) and
 * its fingerprint (what it posts back to switch it on); a changed one also carries what it was.
 */
export function toolRows(m: Messages, tools: readonly McpToolEntry[]): McpToolRow[] {
  return tools.map((tool): McpToolRow => {
    const base = {
      remoteName: tool.remoteName,
      exposedName: tool.exposedName,
      title: tool.title,
      description: tool.description,
      inputSchema: pretty(tool.inputSchema),
      fingerprint: tool.fingerprint,
      personalData: tool.personalData,
      recordFields: tool.recordFields,
      properties: topLevelProperties(tool.inputSchema).map(([name]) => name),
      exampleInput: pretty(Object.fromEntries(exampleProperties(tool.inputSchema).map(([name, property]) => [name, emptyValue(property)]))),
    };
    if (!tool.supported && tool.reason !== undefined) return { ...base, state: "unsupported", reason: { code: tool.reason, text: m.tools.mcp.editor.reasons[tool.reason] } };
    if (tool.previous !== undefined) {
      return {
        ...base,
        state: "changed",
        change: {
          before: { description: tool.previous.description, inputSchema: pretty(tool.previous.inputSchema) },
          after: { description: tool.description, inputSchema: base.inputSchema },
        },
      };
    }
    return { ...base, state: tool.enabled ? "active" : "off" };
  });
}

/** One tool's row post: the tool, the options and the fingerprint of the text the admin saw. */
export function readOptionsForm(formData: FormData): { remoteName: string; options: McpToolOptions } {
  return {
    remoteName: text(formData, "remoteName") ?? "",
    options: {
      enabled: on(formData, "enabled"),
      personalData: on(formData, "personalData"),
      // The row offers the properties of the schema it holds; one more than the core takes lets it say `too_many`.
      recordFields: formData
        .getAll("recordFields")
        .filter((value): value is string => typeof value === "string")
        .slice(0, TOOL_LIMITS.maxProperties + 1),
      fingerprint: text(formData, "fingerprint"),
    },
  };
}

/** What the page says after a refused save of a tool: the key of `tools.mcp.editor.problems`. */
export type ToolProblem = "unsupported" | "stale" | "too_many_active" | "record_invalid" | "record_too_many" | "gone";

/** Whether a query value is one of the problems the page words (it comes from a URL). */
export const isToolProblem = (m: Messages, value: string | undefined): value is ToolProblem => value !== undefined && Object.hasOwn(m.tools.mcp.editor.problems, value);

/** The refusal of a tool save as a problem, the most important when there are several; null when it is not a core refusal (the caller rethrows). */
export function problemOf(error: unknown): ToolProblem | null {
  if (!(error instanceof InvalidInputError)) return null;
  const codes = new Set(Object.entries(error.fields).map(([field, code]) => `${field}.${code}`));
  // The row always sends the fingerprint, so a missing one is a page that is not the current one.
  if (codes.has("enabled.stale") || codes.has("fingerprint.required")) return "stale";
  if (codes.has("enabled.unsupported")) return "unsupported";
  if (codes.has("enabled.too_many_active")) return "too_many_active";
  if (codes.has("recordFields.invalid")) return "record_invalid";
  if (codes.has("recordFields.too_many")) return "record_too_many";
  return null;
}
