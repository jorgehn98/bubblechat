import { z } from "zod";

import type { CallToolInput, ToolCallResult, ToolDefinition } from "@/cores/tools";

import { ToolFailure, type AgentInputSchema, type AgentTool } from "../tools";

/**
 * The two channels of `tools` that `agent` uses (webhook and MCP tools alike); tests pass fakes. A definition has no
 * URL, header or secret: its `inputSchema` is a Zod schema (webhook) or the MCP server's JSON Schema, handed to the
 * model as it is. `callTool` never throws; `isError` is MCP's: the tool ran and says it failed.
 */
export interface ExternalTools {
  toolset(botId: string): Promise<readonly ToolDefinition[]>;
  callTool(input: CallToolInput): Promise<ToolCallResult>;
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

function inputSchemaOf(definition: ToolDefinition["inputSchema"]): AgentInputSchema | null {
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
  definitions: readonly ToolDefinition[],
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
        return { data: result.data, ...(result.isError === true ? { reportedError: true as const } : {}) };
      },
      recordInput: recordedFields(definition.recordFields),
    });
  }
  return { tools, dropped };
}