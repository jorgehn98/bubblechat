import { z } from "zod";
import { describe, expect, it, vi } from "vitest";

import type { ToolDefinition } from "@/cores/tools";

import { BUILTIN_NAMES, externalTools, recordedFields, type ExternalTools } from "./external";

const callTool = vi.fn<ExternalTools["callTool"]>();
const definition = (over: Record<string, unknown> = {}): ToolDefinition =>
  ({
    kind: "mcp",
    key: "mcp:s:echo",
    name: "crm_echo",
    description: "Echoes",
    inputSchema: { jsonSchema: { type: "object", properties: { text: { type: "string" }, region: { type: "string" } } } },
    timeoutMs: 5000,
    personalData: false,
    recordFields: ["text"],
    ...over,
  }) as ToolDefinition;

describe("what is recorded of an external call's input", () => {
  it("keeps only the names the JSON Schema declares, and the value only of the recorded fields", () => {
    const record = recordedFields(["text"], new Set(["text", "region"]));
    expect(record({ text: "hi", region: "eu", "ana@example.com": 1, extra: 2 })).toEqual({ fields: ["text", "region"], values: { text: "hi" } });
  });

  it("keeps no name at all when the schema declares none", () => {
    expect(recordedFields([], new Set())({ anything: 1 })).toEqual({ fields: [] });
  });

  it("leaves out a name that does not look like a property name, and survives an input that is not an object", () => {
    expect(recordedFields([])({ "ana@example.com": 1, ok_name: 2 })).toEqual({ fields: ["ok_name"] });
    for (const input of ["text", 7, null, undefined, ["a"], true]) expect(recordedFields(["text"], new Set(["text"]))(input)).toEqual({ fields: [] });
  });
});

const limited = (personalData: unknown) => externalTools([definition({ personalData })], callTool, BUILTIN_NAMES).tools[0]?.limited;

describe("building external tools", () => {
  it("reserves the built-in names whether or not they are active, and the first of a repeated name keeps it", () => {
    for (const name of BUILTIN_NAMES) {
      expect(externalTools([definition({ name })], callTool, BUILTIN_NAMES)).toMatchObject({ tools: [], dropped: [{ key: "mcp:s:echo", reason: "name_conflict" }] });
    }
    const built = externalTools([definition(), definition({ key: "mcp:s:other" })], callTool, BUILTIN_NAMES);
    expect(built.tools.map((tool) => tool.name)).toEqual(["crm_echo"]);
    expect(built.dropped).toEqual([{ key: "mcp:s:other", reason: "name_conflict" }]);
  });

  it("drops a malformed definition and keeps the others, whatever is wrong with it", () => {
    const zodTool = definition({ kind: "http", key: "http:1", name: "fine", inputSchema: { zod: z.strictObject({ a: z.string() }) } });
    const built = externalTools(
      [
        definition({ inputSchema: undefined }),
        definition({ key: "mcp:s:b", name: "b", recordFields: 42 }),
        definition({ key: "mcp:s:c", name: "c", inputSchema: { zod: "not a schema" } }),
        null as unknown as ToolDefinition,
        zodTool,
      ],
      callTool,
      BUILTIN_NAMES,
    );
    expect(built.tools.map((tool) => tool.name)).toEqual(["fine"]);
    expect(built.dropped.map((entry) => entry.reason)).toEqual(["invalid_definition", "invalid_definition", "invalid_schema", "invalid_definition"]);
  });

  it("treats anything but exactly false as personal data", () => {
    expect(limited(false)).toEqual({ personalData: false });
    for (const value of [true, undefined, null, 0, "no"]) expect(limited(value)).toEqual({ personalData: true });
  });

  it("tells callTool whether the conversation is a test of the panel (#11)", async () => {
    callTool.mockReset().mockResolvedValue({ ok: true, data: "done" });
    const [tool] = externalTools([definition()], callTool, BUILTIN_NAMES).tools;
    const context = { signal: new AbortController().signal, conversationId: "c", clientId: "k", botId: "b", appearanceId: "a", language: "es", turnId: "t", toolCallId: "1" };
    await tool?.run({ text: "hi" }, { ...context, test: true });
    await tool?.run({ text: "hi" }, context);
    expect(callTool.mock.calls.map(([input]) => input.context.test)).toEqual([true, false]);
  });

  it("hands on the minutes a call saved apart from the data, which is all the model reads", async () => {
    callTool.mockReset().mockResolvedValue({ ok: true, data: { stock: 7 }, timeSavedMinutes: 5 });
    const [tool] = externalTools([definition({ kind: "http" })], callTool, BUILTIN_NAMES).tools;
    const context = { signal: new AbortController().signal, conversationId: "c", clientId: "k", botId: "b", appearanceId: "a", language: "es", turnId: "t", toolCallId: "1" };
    expect(await tool?.run({ text: "hi" }, context)).toEqual({ data: { stock: 7 }, timeSavedMinutes: 5 });
  });
});
