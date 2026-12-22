import { jsonSchema, tool, type JSONSchema7, type ToolSet } from "ai";
import { z } from "zod";

import { isRecord } from "./errors";
import type { ToolSpec } from "./input";

/** The longest text a tool may add to the visitor's answer; anything longer is dropped, not cut. */
export const MAX_APPEND_CHARS = 4000;

/**
 * The only thing the model learns when a tool fails. The SDK sends `error.message`
 * to the model, and a tool's own message may carry data it must not read.
 */
export const TOOL_FAILED_MESSAGE = "Tool execution failed";

const isJson = (value: unknown): boolean => {
  try {
    return JSON.stringify(value) !== undefined;
  } catch {
    return false;
  }
};

/**
 * The specs as SDK tools, plus what the stream loop needs to know about their
 * calls. The SDK validates the input against each schema before `execute` and
 * answers a call to an unknown tool itself; both reach the model as tool errors
 * that never pass through here, which is how `wasRun` tells them apart.
 */
export function createToolRuntime(specs: readonly ToolSpec[], turnId: string, callSignal: AbortSignal) {
  const started = new Set<string>();
  const appended = new Map<string, string>();

  const sdkTools: ToolSet = {};
  for (const spec of specs) {
    sdkTools[spec.name] = tool({
      description: spec.description,
      // A JSON Schema goes without `validate`: the SDK then hands the model's arguments to `execute` as they came.
      // Some models refuse the whole request over an object schema without `properties`, so a tool without parameters gets an empty one.
      inputSchema:
        spec.inputSchema instanceof z.ZodType
          ? spec.inputSchema
          : jsonSchema<unknown>({ ...spec.inputSchema.jsonSchema, properties: spec.inputSchema.jsonSchema.properties ?? {} } as JSONSchema7),
      execute: async (input: unknown, { toolCallId, abortSignal }) => {
        started.add(toolCallId);
        let outcome: unknown;
        try {
          outcome = await spec.execute(input, { abortSignal: abortSignal ?? callSignal, turnId, toolCallId });
        } catch {
          throw new Error(TOOL_FAILED_MESSAGE);
        }
        if (!isRecord(outcome) || !isJson(outcome.output)) throw new Error(TOOL_FAILED_MESSAGE);
        const { appendText } = outcome;
        if (typeof appendText === "string" && appendText.length > 0 && appendText.length <= MAX_APPEND_CHARS) appended.set(toolCallId, appendText);
        return outcome.output;
      },
    });
  }

  return {
    sdkTools,
    /** Whether the call reached the spec's `execute`. */
    wasRun: (toolCallId: string) => started.has(toolCallId),
    /** The text a finished call asked to append, once. */
    takeAppend(toolCallId: string): string | undefined {
      const text = appended.get(toolCallId);
      appended.delete(toolCallId);
      return text;
    },
  };
}
