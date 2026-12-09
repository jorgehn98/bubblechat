import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BUILTIN_TOOLS, externalReport } from "./external";

describe("BUILTIN_TOOLS", () => {
  // agent does not export its tool names and privacy may not read its internals: the list is a copy, and this keeps it from drifting.
  it("names exactly the tools agent defines by itself", () => {
    const folder = path.join(process.cwd(), "src/cores/agent/internal/builtin");
    const defined = readdirSync(folder)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .flatMap((file) => [...readFileSync(path.join(folder, file), "utf8").matchAll(/^\s*name: "([a-z][a-z0-9_]*)",/gm)].map((match) => match[1] as string));
    expect(defined.toSorted()).toEqual([...BUILTIN_TOOLS].toSorted());
  });
});

describe("externalReport", () => {
  const at = new Date("2026-06-01T10:00:00Z");

  it("lists the delivered leads and the calls to tools that are not built in, by name only", () => {
    const report = externalReport(
      [
        { id: "lead-1", deliveredAt: at },
        { id: "lead-2", deliveredAt: null },
      ],
      [
        {
          conversation: { id: "conv-1" },
          toolCalls: [
            { name: "search_knowledge", code: null, at },
            { name: "stock_check", code: null, at },
            { name: "crm_note", code: null, at },
          ],
        },
        { conversation: { id: "conv-2" }, toolCalls: [{ name: "save_contact", code: null, at }] },
      ],
    );
    expect(report).toEqual({
      deliveredLeads: [{ leadId: "lead-1", deliveredAt: at }],
      externalToolCalls: [
        { conversationId: "conv-1", name: "stock_check", at },
        { conversationId: "conv-1", name: "crm_note", at },
      ],
    });
  });

  it("reports nothing for nothing", () => {
    expect(externalReport([], [])).toEqual({ deliveredLeads: [], externalToolCalls: [] });
  });
});
