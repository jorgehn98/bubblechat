import {
  TOOL_LIMITS,
  type McpServerConfig,
  type McpServerInput,
  type McpToolEntry,
  type McpToolOptions,
  type RefreshMcpResult,
  type TestMcpToolResult,
} from "@/cores/tools";
import { InvalidInputError } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";
import { errorCodeText } from "@/ui/templates/leads/delivery";
import { fill } from "@/ui/templates/fill";

import { describePathErrors, errorText, type ErrorTarget } from "../../../_errors";
import { callCodes, durationText, echoHeaders, headerValues, readHeaders, reentryRows, seconds, timeoutMsOf } from "../tools/_form";
import type { McpTestView, McpToolView, NameList, RefreshView, ServerEditorValues } from "./_editor";

/** The form's post, as the core takes it and as the form takes it back. */
export type PostedServer = { input: Omit<McpServerInput, "id">; timeoutSeconds: string };

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};
const on = (formData: FormData, name: string): boolean => formData.get(name) === "on";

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
export function valuesOf(server: McpServerConfig): ServerEditorValues {
  return {
    prefix: server.prefix,
    url: server.url,
    headers: headerValues(server.headers),
    timeoutSeconds: seconds(server.timeoutMs),
    enabled: server.enabled,
  };
}

/** The form from what was posted, after a refusal: everything as typed except the secrets' values, which never come back. */
export function echoOf(posted: PostedServer, reentry: ReadonlySet<number>): ServerEditorValues {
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
export const NEW_SERVER: ServerEditorValues = {
  prefix: "",
  url: "",
  headers: [],
  timeoutSeconds: seconds(TOOL_LIMITS.timeoutMs.default),
  enabled: false,
};

/** The limits the form's texts and controls quote, from the constants the core enforces. */
export function serverLimits() {
  return { timeoutMin: String(TOOL_LIMITS.timeoutMs.min / 1000), timeoutMax: String(TOOL_LIMITS.timeoutMs.max / 1000) };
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

/** Seconds-and-date line of what the last listing negotiated, and the last error line, for the connection card. */
export function connectionOf(m: Messages, locale: Locale, server: McpServerConfig): { status: string; lastError?: string } {
  const t = m.tools.mcp.editor.connect;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const name = server.serverName === null ? null : [server.serverName, server.serverVersion].filter((part) => part !== null).join(" ");
  return {
    status:
      server.refreshedAt === null || server.protocolVersion === null
        ? t.never
        : fill(t.status, {
            date: when.format(server.refreshedAt),
            protocol: server.protocolVersion,
            server: name === null ? "" : fill(t.server, { name }),
          }),
    lastError:
      server.lastErrorCode === null
        ? undefined
        : fill(t.lastError, { error: mcpCodeText(server.lastErrorCode, m), date: server.lastErrorAt === null ? "" : when.format(server.lastErrorAt) }),
  };
}

const SHOWN_NAMES = 10;
const nameList = (names: readonly string[]): NameList => ({ names: names.slice(0, SHOWN_NAMES), more: Math.max(0, names.length - SHOWN_NAMES) });

/** The result of "Connect and list" as the screen shows it. */
export function refreshViewOf(m: Messages, result: RefreshMcpResult): RefreshView {
  if (!result.ok) return { ok: false, code: result.code, text: mcpCodeText(result.code, m) };
  const server = result.serverName === null ? null : [result.serverName, result.serverVersion].filter((part) => part !== null).join(" ");
  return {
    ok: true,
    protocol: result.protocolVersion,
    server,
    added: nameList(result.added),
    changed: nameList(result.changed),
    removed: nameList(result.removed),
  };
}

/** Control and format characters (bidi marks, zero-width, tags) hide or reorder text; line breaks and tabs stay. */
const INVISIBLE = /(?![\n\t])[\p{Cc}\p{Cf}]/gu;

/** A test's answer as the screen shows it, already worded. */
export function testViewOf(m: Messages, locale: Locale, result: TestMcpToolResult): McpTestView {
  return {
    ok: result.ok,
    isError: "isError" in result && result.isError === true ? true : undefined,
    code: result.code,
    codeText: result.code === undefined ? undefined : mcpCodeText(result.code, m),
    duration: durationText(locale, result.durationMs),
    // The result is text a third party wrote: what the admin reads must not be something other than what is there.
    preview: "preview" in result ? result.preview?.replace(INVISIBLE, "") : undefined,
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

/** The cached tools as the screen takes them: the schema itself only travels for a tool that changed. */
export function toolViews(tools: readonly McpToolEntry[]): McpToolView[] {
  return tools.map((tool) => {
    const properties = topLevelProperties(tool.inputSchema);
    return {
      remoteName: tool.remoteName,
      exposedName: tool.exposedName,
      title: tool.title,
      description: tool.description,
      fingerprint: tool.fingerprint,
      supported: tool.supported,
      reason: tool.reason,
      enabled: tool.enabled,
      personalData: tool.personalData,
      recordFields: tool.recordFields,
      properties: properties.map(([name]) => name),
      schema: pretty(tool.inputSchema),
      example: pretty(Object.fromEntries(exampleProperties(tool.inputSchema).map(([name, property]) => [name, emptyValue(property)]))),
      changed: tool.previous === undefined ? undefined : { before: { description: tool.previous.description, schema: pretty(tool.previous.inputSchema) } },
    };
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

/** The messages of a refused tool save, without repeats; null when it is not a core refusal (the caller rethrows). */
export function describeOptionsRefusal(m: Messages, error: unknown): string[] | null {
  if (!(error instanceof InvalidInputError)) return null;
  const t = m.tools.mcp.editor.tools.errors;
  const words: Partial<Record<string, string>> = {
    "enabled.unsupported": t.unsupported,
    "enabled.stale": t.stale,
    "enabled.too_many_active": t.too_many_active,
    // The row always sends the fingerprint, so a missing one is a page that is not the current one.
    "fingerprint.required": t.stale,
    "recordFields.invalid": t.recordInvalid,
    "recordFields.too_many": t.recordTooMany,
  };
  return [...new Set(Object.entries(error.fields).map(([field, code]) => words[`${field}.${code}`] ?? errorText(m, code)))];
}
