import type { LanguageModelMiddleware } from "ai";

import { isRecord } from "./errors";

type ModelStream = Awaited<ReturnType<NonNullable<LanguageModelMiddleware["wrapStream"]>>>["stream"];
type StreamPart = ModelStream extends ReadableStream<infer Part> ? Part : never;

/** A tool call as its raw chunks tell it: the arguments so far, and whether its `tool-call` part has gone by. */
interface RawCall {
  text: string;
  emitted: boolean;
}

/**
 * OpenRouter's SDK completes what the model left broken: when the stream ends it sends `{}` for a call whose arguments
 * are not JSON, and turns a missing or `error` finish reason into `tool-calls`. Both would run a tool with an input the
 * model never wrote. This puts back what arrived, so the SDK refuses such a call and a cut step runs nothing (MDL-D9).
 * It needs the raw chunks in the stream (`include.rawChunks`).
 */
export const faithfulToolCalls: LanguageModelMiddleware = {
  wrapStream: async ({ doStream }) => {
    const { stream, ...rest } = await doStream();
    // By the index the chunks give each call: ids may be missing or repeated, and then the SDK makes up its own.
    const calls: RawCall[] = [];
    // The arguments of each call the last chunk touched, right after each of its deltas.
    let latest: { call: RawCall; text: string }[] = [];

    const readRaw = (raw: unknown) => {
      latest = [];
      const choice: unknown = isRecord(raw) && Array.isArray(raw.choices) ? raw.choices[0] : undefined;
      const deltas = isRecord(choice) && isRecord(choice.delta) ? choice.delta.tool_calls : undefined;
      for (const delta of Array.isArray(deltas) ? (deltas as unknown[]) : []) {
        if (!isRecord(delta)) continue;
        // Without an index it continues the last call, as the SDK reads it.
        const index = typeof delta.index === "number" ? delta.index : calls.length - 1;
        const call = (calls[index] ??= { text: "", emitted: false });
        const piece = isRecord(delta.function) ? delta.function.arguments : undefined;
        if (typeof piece === "string") call.text += piece;
        latest.push({ call, text: call.text });
      }
    };

    /** The input of a `tool-call` part as the model wrote it. */
    const writtenInput = (input: string): string => {
      // Whole arguments go out right after the delta that completes them, exactly as they arrived.
      const whole = latest.find(({ call, text }) => !call.emitted && text === input)?.call;
      if (whole) {
        whole.emitted = true;
        return input;
      }
      // The rest go out at the end, in index order: no arguments at all, which is an empty object, or malformed ones.
      const left = calls.find((call) => call && !call.emitted);
      if (!left) return input;
      left.emitted = true;
      return left.text.trim() === "" ? input : left.text;
    };

    return {
      ...rest,
      stream: stream.pipeThrough(
        new TransformStream<StreamPart, StreamPart>({
          transform(part, controller) {
            if (part.type === "raw") readRaw(part.rawValue);
            if (part.type === "tool-call") controller.enqueue({ ...part, input: writtenInput(part.input) });
            else if (part.type === "finish" && part.finishReason.unified === "tool-calls" && (part.finishReason.raw ?? "error") === "error") {
              controller.enqueue({ ...part, finishReason: { ...part.finishReason, unified: "other" } });
            } else controller.enqueue(part);
          },
        }),
      ),
    };
  },
};
