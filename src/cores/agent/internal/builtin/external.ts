import { z } from "zod";

import { ToolFailure, type AgentInputSchema, type AgentTool } from "../tools";

/**
 * What `agent` reads of a tool that the bot's `tools` core offers (webhook or MCP): the name and description the
 * admin (or the MCP server) wrote, the schema of its input, its limits. Never a URL, a header or a secret. The shape
 * is the one `tools.toolset` returns; `inputSchema` also admits the `{ jsonSchema }` of an MCP tool, passed on as is.
 */
export interface ExternalDefinition {
  key: string;
  name: string;
  description: string;
  inputSchema: { zod: z.ZodType } | { jsonSchema: Record<string, unknown> };
  timeoutMs: number;
  personalData: boolean;
  recordFields: readonly string[];
}

export type ExternalCallResult =
  | { ok: true; data: unknown; isError?: boolean; resultCount?: number }
  | { ok: false; code: string };

/** The two channels of `tools` that `agent` uses; tests pass fakes. `isError` is MCP's: the tool ran and says it failed. */
export interface ExternalTools {
  toolset(botId: string): Promise<readonly ExternalDefinition[]>;
  callTool(input: {
    botId: string;
    key: string;
    input: unknown;
    context: { conversationId: string; turnId: string; toolCallId: string; language: string; appearanceId: string };
    signal?: AbortSignal;
  }): Promise<ExternalCallResult>;
}

// What `models` accepts of a tool (MDL-D9); one of those refusals would take the whole turn down, so a tool
// that would not pass is left out here. The same name pattern is what `cnv_tool_calls` accepts.
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_DESCRIPTION_CHARS = 2000;
export const MAX_TOOLS = 32;

export type DropReason = "name_conflict" | "invalid_name" | "invalid_description" | "invalid_schema" | "too_many_tools";

/** A key name worth keeping in the log: what a schema property looks like, not text the model could fill with a visitor's data. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MAX_RECORDED_FIELDS = 50;

/**
 * What of an external call's input is stored in the conversation's log (the client reads it): the names of the
 * fields the model sent, and the value only of those the admin put in `recordFields`; the value of any other is
 * never kept. Names that do not look like a property name are left out, since a model can write anything there.
 */
export function recordedFields(recordFields: readonly string[]) {
  const wanted = new Set(recordFields);
  return (input: unknown): { fields: string[]; values?: Record<string, unknown> } => {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return { fields: [] };
    const keys = Object.keys(input);
    const values = Object.fromEntries(keys.filter((key) => wanted.has(key)).map((key) => [key, (input as Record<string, unknown>)[key]]));
    return { fields: keys.filter((key) => FIELD_NAME.test(key)).slice(0, MAX_RECORDED_FIELDS), ...(Object.keys(values).length > 0 ? { values } : {}) };
  };
}

const isObjectSchema = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && (value as { type?: unknown }).type === "object";

function inputSchemaOf(definition: ExternalDefinition["inputSchema"]): AgentInputSchema | null {
  if ("zod" in definition) return definition.zod instanceof z.ZodType ? definition.zod : null;
  return isObjectSchema(definition.jsonSchema) ? { jsonSchema: definition.jsonSchema } : null;
}

/**
 * The external tools of a turn as `AgentTool`s, after the built-ins: `taken` has the names of the tools the turn
 * already offers. A definition whose name repeats one of them (the first keeps it), or that `models` would
 * refuse (name, description, schema, or more than 32 tools in all), is dropped and listed in `dropped`: one of those
 * would take the whole turn down. Each tool's `run` is `tools.callTool` with the turn's ids; a failed call throws
 * `ToolFailure` with the code of the destination, which the log keeps and the model never reads.
 */
export function externalTools(
  definitions: readonly ExternalDefinition[],
  callTool: ExternalTools["callTool"],
  taken: ReadonlySet<string>,
): { tools: AgentTool[]; dropped: Array<{ key: string; reason: DropReason }> } {
  const names = new Set(taken);
  const tools: AgentTool[] = [];
  const dropped: Array<{ key: string; reason: DropReason }> = [];
  for (const definition of definitions) {
    const { key, name, description } = definition;
    const inputSchema = inputSchemaOf(definition.inputSchema);
    const reason: DropReason | null =
      typeof name !== "string" || !TOOL_NAME.test(name)
        ? "invalid_name"
        : names.has(name)
          ? "name_conflict"
          : typeof description !== "string" || description.length < 1 || description.length > MAX_DESCRIPTION_CHARS
            ? "invalid_description"
            : inputSchema === null
              ? "invalid_schema"
              : names.size >= MAX_TOOLS
                ? "too_many_tools"
                : null;
    if (reason !== null || inputSchema === null) {
      dropped.push({ key, reason: reason ?? "invalid_schema" });
      continue;
    }
    names.add(name);
    tools.push({
      name,
      description,
      inputSchema,
      timeoutMs: definition.timeoutMs,
      limited: { personalData: definition.personalData },
      async run(input, { botId, conversationId, turnId, toolCallId, language, appearanceId, signal }) {
        const result = await callTool({ botId, key, input, context: { conversationId, turnId, toolCallId, language, appearanceId }, signal });
        if (!result.ok) throw new ToolFailure(result.code);
        const { data, isError, resultCount } = result;
        return { data, ...(typeof resultCount === "number" ? { resultCount } : {}), ...(isError === true ? { reportedError: true as const } : {}) };
      },
      recordInput: recordedFields(definition.recordFields),
    });
  }
  return { tools, dropped };
}