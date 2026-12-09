import type { ZodType } from "zod";

import type { HeaderView } from "@/platform/outbound";

/** What a webhook tool's stored context fields may point at (TOL-D5). */
export const CONTEXT_SOURCES = ["conversation_id", "language", "bot_id", "appearance_id"] as const;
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

/** The key `agent` and the model use for a webhook tool; the MCP keys (`mcp:<serverId>:<remoteName>`) join them later. */
export const httpKey = (toolId: string) => `http:${toolId}`;

/** The context of one call, as `agent` knows it. */
export interface ToolCallContext {
  conversationId: string;
  turnId: string;
  toolCallId: string;
  language: string;
  appearanceId: string;
}

export type ToolCallResult = { ok: true; data: unknown } | { ok: false; code: string };

export type TestToolResult =
  | { ok: boolean; status?: number; code?: string; durationMs: number; preview?: string }
  /** The input does not fit the schema: nothing was sent. `issues` maps a property to a Zod issue code. */
  | { ok: false; code: "invalid_input"; durationMs: 0; issues: Record<string, string> };

/** One entry of a bot's tool list: enough for the list, never the URL path, query or headers. */
export interface ToolSummary {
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

/** What `agent` offers the model: no URL, no headers. */
export interface ToolDefinition {
  key: string;
  kind: "http";
  name: string;
  description: string;
  inputSchema: { zod: ZodType };
  timeoutMs: number;
  personalData: boolean;
  recordFields: string[];
}
