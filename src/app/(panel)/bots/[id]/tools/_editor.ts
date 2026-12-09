// What the editor's client code shares with the server around it: no server imports, because the
// editor (a client component) imports this file and its bundle must not pull in the core.
import type { ContextSource } from "@/cores/tools";
import type { WebhookHeader } from "@/ui/templates/leads/LeadFormTemplate";

/** The most properties of a schema the editor offers for the log (the core's limit, `TOOL_LIMITS.maxProperties`; a test keeps them equal). */
export const MAX_PROPERTIES = 20;

/** What a context field may point at, in the order the select offers them. */
export const CONTEXT_SOURCES = ["conversation_id", "language", "bot_id", "appearance_id"] as const satisfies readonly ContextSource[];

export type ContextRow = { key: string; source: ContextSource };

/** The whole editor as it is built (and rebuilt after a save): never a secret's value. */
export type ToolEditorValues = {
  name: string;
  description: string;
  method: "POST" | "GET";
  url: string;
  headers: WebhookHeader[];
  inputSchema: string;
  context: ContextRow[];
  /** As typed: the editor shows what the admin wrote, even if it is not a number. */
  timeoutSeconds: string;
  personalData: boolean;
  recordFields: string[];
  enabled: boolean;
};

/** The first properties of a schema text, as the editor offers them for the log; nothing when the text is not a schema. */
export function propertyNames(schemaText: string): string[] {
  try {
    const parsed: unknown = JSON.parse(schemaText);
    const properties = typeof parsed === "object" && parsed !== null ? (parsed as { properties?: unknown }).properties : undefined;
    return typeof properties === "object" && properties !== null && !Array.isArray(properties) ? Object.keys(properties).slice(0, MAX_PROPERTIES) : [];
  } catch {
    return [];
  }
}

/** The schema a new tool starts with, and the example the help shows. */
export const EXAMPLE_SCHEMA = JSON.stringify(
  {
    type: "object",
    properties: {
      reference: { type: "string", description: "Reference of the product, as returned by search_catalogue", maxLength: 40 },
      quantity: { type: "integer", description: "Units to check", minimum: 1, maximum: 100 },
    },
    required: ["reference"],
  },
  null,
  2,
);

