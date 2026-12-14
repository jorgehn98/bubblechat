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

/**
 * The names of the built-in tools, reserved for them whether or not each is active in this turn: an external tool
 * can never take one, so a bot that turns a built-in on later does not get a repeated name.
 */
export const BUILTIN_NAMES: ReadonlySet<string> = new Set(["search_knowledge", "search_catalogue", "get_catalogue_item", "begin_contact", "save_contact"]);

export type DropReason = "name_conflict" | "invalid_name" | "invalid_description" | "invalid_schema" | "invalid_definition";

/** A key name worth keeping in the log: what a schema property looks like, not text the model could fill with a visitor's data. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MAX_RECORDED_FIELDS = 50;

/**
 * What of an external call's input is stored in the conversation's log (the client reads it): the names of the
 * fields the model sent, and the value only of those the admin put in `recordFields`; the value of any other is
 * never kept. Only names that the tool's schema declares are kept (`declared`; `null` when the schema is a Zod
 * object, which already rejects any other key), and only if they look like a property name: a model can write
 * anything as the key of an input that nobody validates, a visitor's email included.
 */
export function recordedFields(recordFields: Iterable<string>, declared: ReadonlySet<string> | null = null) {
  const wanted = new Set(recordFields);
  return (input: unknown): { fields: string[]; values?: Record<string, unknown> } => {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return { fields: [] };
    const keys = Object.keys(input).filter((key) => declared === null || declared.has(key));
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

/** The property names a JSON Schema declares; none if it has no `properties`. */
function declaredProperties(schema: Record<string, unknown>): Set<string> {
  const { properties } = schema;
  return new Set(typeof properties === "object" && properties !== null && !Array.isArray(properties) ? Object.keys(properties) : []);
}

/**
 * The external tools of a turn as `AgentTool`s, after the built-ins: `taken` has the names already used (always
 * `BUILTIN_NAMES`). A definition whose name repeats one of them (the first keeps it), that `models` would refuse (name,
 * description or schema) or that is malformed in any way is dropped and listed in
 * `dropped`: any of those would take the whole turn down. Each tool is built on its own, so one bad definition
 * leaves the others. Each tool's `run` is `tools.callTool` with the turn's ids; a failed call throws `ToolFailure`
 * with the code of the destination, which the log keeps and the model never reads. A tool whose `personalData` is
 * anything but exactly `false` counts as one that sends personal data.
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
    const key = typeof definition?.key === "string" ? definition.key : "";
    try {
      const { name, description } = definition;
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
                : null;
      if (reason !== null || inputSchema === null) {
        dropped.push({ key, reason: reason ?? "invalid_schema" });
        continue;
      }
      const declared = "jsonSchema" in inputSchema ? declaredProperties(inputSchema.jsonSchema) : null;
      const tool: AgentTool = {
        name,
        description,
        inputSchema,
        limited: { personalData: definition.personalData !== false },
        external: true,
        async run(input, { botId, conversationId, turnId, toolCallId, language, appearanceId, test, signal, timeoutMs, mcpConcurrentCalls }) {
          const result = await callTool({
            botId,
            key,
            input,
            context: { conversationId, turnId, toolCallId, language, appearanceId, test: test === true },
            signal,
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
            ...(mcpConcurrentCalls === undefined ? {} : { mcpConcurrentCalls }),
          });
          if (!result.ok) throw new ToolFailure(result.code);
          return {
            data: result.data,
            ...(result.isError === true ? { reportedError: true as const } : {}),
            ...(result.timeSavedMinutes === undefined ? {} : { timeSavedMinutes: result.timeSavedMinutes }),
          };
        },
        recordInput: recordedFields(definition.recordFields, declared),
      };
      names.add(name);
      tools.push(tool);
    } catch {
      dropped.push({ key, reason: "invalid_definition" });
    }
  }
  return { tools, dropped };
}
