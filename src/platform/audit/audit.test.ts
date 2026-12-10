import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { InvalidRecordError } from "@/platform/events/codes";

import { record, type AuditActor, type AuditChange, type AuditSubject } from "./audit";

const unreachable = new Proxy({} as Db, {
  get() {
    throw new Error("database touched");
  },
});

const actor = { type: "admin", id: "usr_1" } as const;
const subject = { type: "bot", id: "bot_1", clientId: "cli_1" };

describe("audit.record input", () => {
  it.each<[string, unknown, unknown, unknown]>([
    ["an unknown actor type", { type: "robot", id: "x" }, subject, { action: "bot.update" }],
    ["free text as subject type", actor, { type: "The Bot", id: "bot_1" }, { action: "bot.update" }],
    ["free text as action", actor, subject, { action: "changed the prompt" }],
    ["a value instead of a field name", actor, subject, { action: "bot.update", fields: ["prompt=Be nice"] }],
    ["a values object", actor, subject, { action: "bot.update", values: { prompt: "Be nice" } }],
    ["a URL as a host", actor, subject, { action: "instance.settings_update", hostsAdded: ["https://user:pw@n8n/x"] }],
    ["free text as a host", actor, subject, { action: "instance.settings_update", hostsRemoved: ["the n8n box"] }],
  ])("rejects %s", async (_, who, what, how) => {
    await expect(
      record(who as AuditActor, what as AuditSubject, how as AuditChange, unreachable),
    ).rejects.toThrow(InvalidRecordError);
  });
});