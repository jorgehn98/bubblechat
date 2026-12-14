import type { ZodType } from "zod";

import type { HeaderView, TimeSaved } from "@/platform/outbound";

/** What a webhook tool's stored context fields may point at (TOL-D5). */
export const CONTEXT_SOURCES = ["conversation_id", "language", "bot_id", "appearance_id", "test"] as const;
export type ContextSource = (typeof CONTEXT_SOURCES)[number];
/** Body or query key to the value taken from the call's context. */
export type ContextFields = Record<string, ContextSource>;

export type PropertyType = "string" | "number" | "integer" | "boolean";

/** A property of the input schema after normalization (TOL-D3): only what the converter understands. */
export type NormalizedProperty =
  | { type: "string"; description?: string; enum?: string[]; format?: "email"; maxLength: number }
  | { type: "number" | "integer"; description?: string; enum?: number[]; minimum?: number; maximum?: number }
  | { type: "boolean"; description?: string };

export interface NormalizedSchema {
  type: "object";
  properties: Record<string, NormalizedProperty>;
  required: string[];
  additionalProperties: false;
}

export type HttpMethod = "POST" | "GET";

/** The key `agent` and the model use for a webhook tool. */
export const httpKey = (toolId: string) => `http:${toolId}`;
/** The key of an MCP tool: the server's id and the tool's name on the server. */
export const mcpKey = (serverId: string, remoteName: string) => `mcp:${serverId}:${remoteName}`;

/** The context of one call, as `agent` knows it. */
export interface ToolCallContext {
  conversationId: string;
  turnId: string;
  toolCallId: string;
  language: string;
  appearanceId: string;
  /** A conversation started from the panel's «Try» (CNV-D18): the call says so, so a flow can skip its real effects (TOL-D5). Absent is false. */
  test?: boolean;
}

/**
 * `isError`: an MCP server reported the failure itself; `data` is its explanation, for the model to read (TOL-D18).
 * `timeSavedMinutes`: what a webhook's response reported (TOL-D24), apart from `data` because the model must not read it.
 */
export type ToolCallResult = { ok: true; data: unknown; isError?: true; timeSavedMinutes?: number } | { ok: false; code: string };

/** A tool of an MCP server as cached, and the admin's permissions on it (TOL-D13). */
export interface McpToolEntry {
  /** The server's own name for it: what `tools/call` sends. */
  remoteName: string;
  /** What the model calls it: `<prefix>_<normalized remote name>`. */
  exposedName: string;
  title?: string;
  description: string;
  /** The server's JSON Schema, as is; `{ type: "object" }` when the tool is not supported. */
  inputSchema: Record<string, unknown>;
  /** SHA-256 of the description and the schema: a change disables an enabled tool. */
  fingerprint: string;
  supported: boolean;
  reason?: McpUnsupportedReason;
  enabled: boolean;
  personalData: boolean;
  recordFields: string[];
  /** What the tool was before the change that disabled it, until the admin enables it again. */
  previous?: { description: string; inputSchema: Record<string, unknown> };
}

export type McpUnsupportedReason = "schema_too_large" | "invalid_schema" | "name_conflict";

export type TestToolResult =
  /** `timeSaved`: what a 2xx said of the minutes it saved, only for the admin to check the flow (TOL-D24). */
  | { ok: boolean; status?: number; code?: string; durationMs: number; preview?: string; timeSaved?: TimeSaved }
  /** The input does not fit the schema: nothing was sent. `issues` maps a property to a Zod issue code. */
  | { ok: false; code: "invalid_input"; durationMs: 0; issues: Record<string, string> };

/** A test of an MCP tool: the call went through (`ok`, with `isError` if the server reported a failure of the tool) or ended in a code. */
export type TestMcpToolResult =
  | { ok: boolean; code?: string; isError?: true; durationMs: number; preview?: string }
  /** The input is not a plain object of at most 16 KiB of JSON: nothing was sent. */
  | { ok: false; code: "invalid_input"; durationMs: 0 };

/** A webhook in a bot's tool list: enough for the list, never the URL path, query or headers. */
export interface HttpToolSummary {
  kind: "http";
  id: string;
  name: string;
  description: string;
  method: HttpMethod;
  /** The URL's host (with its port, if any) and nothing else. */
  host: string;
  enabled: boolean;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  updatedAt: Date;
}

/** One entry of a bot's tool list. */
export type ToolSummary = HttpToolSummary | McpServerSummary;

/** One MCP server in the same list. */
export interface McpServerSummary {
  kind: "mcp";
  id: string;
  prefix: string;
  host: string;
  enabled: boolean;
  /** Cached tools, and how many of them are enabled or carry a `previous` (changed since the admin approved them). */
  toolCount: number;
  enabledCount: number;
  changedCount: number;
  protocolVersion: string | null;
  serverName: string | null;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  refreshedAt: Date | null;
  updatedAt: Date;
}

/** A webhook tool for the admin's editor. Secret headers are only `configured`. */
export interface HttpToolConfig {
  id: string;
  botId: string;
  name: string;
  description: string;
  url: string;
  method: HttpMethod;
  headers: HeaderView[];
  /** The normalized schema as indented JSON text: what the editor shows and edits. */
  inputSchema: string;
  contextFields: ContextFields;
  timeoutMs: number;
  personalData: boolean;
  recordFields: string[];
  enabled: boolean;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A MCP server for the admin's screen. Secret headers are only `configured`. */
export interface McpServerConfig {
  id: string;
  botId: string;
  prefix: string;
  url: string;
  headers: HeaderView[];
  timeoutMs: number;
  enabled: boolean;
  protocolVersion: string | null;
  serverName: string | null;
  serverVersion: string | null;
  refreshedAt: Date | null;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  /** In remoteName order. */
  tools: McpToolEntry[];
  createdAt: Date;
  updatedAt: Date;
}

/** What `agent` offers the model: no URL, no headers. */
export type ToolDefinition =
  | {
      key: string;
      kind: "http";
      name: string;
      description: string;
      inputSchema: { zod: ZodType };
      personalData: boolean;
      recordFields: string[];
    }
  | {
      /** `mcp:<serverId>:<remoteName>`. */
      key: string;
      kind: "mcp";
      name: string;
      description: string;
      /** The server's schema as is: the server validates the input, not this process. */
      inputSchema: { jsonSchema: Record<string, unknown> };
      personalData: boolean;
      recordFields: string[];
    };
