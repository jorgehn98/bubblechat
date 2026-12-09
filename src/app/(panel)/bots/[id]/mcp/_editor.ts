// What the MCP server screen's client code shares with the server around it: no server imports, because the
// screen (a client component) imports this file and its bundle must not pull in the core.
import type { WebhookHeader } from "@/ui/templates/leads/LeadFormTemplate";

/** The server's configuration form as it is built (and rebuilt after a save): never a secret's value. */
export type ServerEditorValues = {
  prefix: string;
  url: string;
  headers: WebhookHeader[];
  /** As typed: the form shows what the admin wrote, even if it is not a number. */
  timeoutSeconds: string;
  enabled: boolean;
};

/**
 * A cached tool as the screen shows it. Everything in it that came from the server (names, description, schema, the
 * properties) is third-party text: the screen renders it as text and never as markup.
 */
export type McpToolView = {
  remoteName: string;
  exposedName: string;
  title?: string;
  description: string;
  /** The entry's fingerprint as read now: what the row posts back to prove the admin saw this text. */
  fingerprint: string;
  supported: boolean;
  reason?: "schema_too_large" | "invalid_schema" | "name_conflict";
  enabled: boolean;
  personalData: boolean;
  recordFields: string[];
  /** The top-level properties of the schema the call log may keep (at most the core's 20). */
  properties: string[];
  /** The whole input schema as indented JSON: what the model reads, so what the admin approves is shown in full. */
  schema: string;
  /** A sample object of the schema for the test: the required properties and an empty value for each. */
  example: string;
  /** Only for a tool that changed since the admin approved it: what it was before. */
  changed?: { before: { description: string; schema: string } };
};

/** A list of remote names, cut to what fits in a notice. */
export type NameList = { names: string[]; more: number };

/** The result of "Connect and list", already worded. */
export type RefreshView =
  | { ok: true; protocol: string; server: string | null; added: NameList; changed: NameList; removed: NameList }
  | { ok: false; code: string; text: string };

/** The result of a test call, already worded. */
export type McpTestView = {
  ok: boolean;
  /** The server answered but said the tool failed. */
  isError?: boolean;
  code?: string;
  codeText?: string;
  duration: string;
  /** Up to 4 KB of the result, to be shown as text and nothing else. */
  preview?: string;
};
