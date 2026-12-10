import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";

import { InvalidRecordError } from "./codes";
import { record, type EventInput } from "./events";

// Validation runs before any database access, so a db that throws proves the input was rejected first.
const unreachable = new Proxy({} as Db, {
  get() {
    throw new Error("database touched");
  },
});

describe("events.record input", () => {
  it.each<[string, unknown]>([
    ["free text as code", { level: "info", code: "Visitor said hello" }],
    ["an unknown level", { level: "debug", code: "widget.loaded" }],
    ["a message field", { level: "error", code: "tool.failed", message: "timeout calling https://x" }],
    ["free text in data", { level: "warn", code: "lead.webhook_failed", data: { email: "ana@example.com" } }],
    ["a sentence in data", { level: "warn", code: "lead.webhook_failed", data: { reason: "server said no" } }],
    ["nested data", { level: "info", code: "bot.updated", data: { change: { model: "x" } } }],
    ["a free-text key in data", { level: "info", code: "bot.updated", data: { "what happened": 1 } }],
    ["free text as subject id", { level: "info", code: "bot.updated", subjectId: "my bot" }],
  ])("rejects %s", async (_, input) => {
    await expect(record(input as EventInput, unreachable)).rejects.toThrow(InvalidRecordError);
  });

  it("never echoes the rejected value in the error", async () => {
    const input = { level: "warn", code: "lead.webhook_failed", data: { reason: "ana@example.com" } } as const;
    await expect(record(input, unreachable)).rejects.toThrow(/^Invalid event: data\.reason: /);
    await expect(record(input, unreachable)).rejects.not.toThrow(/ana@example/);
  });
});