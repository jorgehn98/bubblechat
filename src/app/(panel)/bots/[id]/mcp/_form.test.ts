import { describe, expect, it } from "vitest";

import type { McpToolEntry } from "@/cores/tools";
import { InvalidInputError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { describeOptionsRefusal, describeServerRefusal, echoOf, mcpCodeText, readOptionsForm, readServerForm, refreshViewOf, testViewOf, toolViews } from "./_form";

const en = dictionary("en");
const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe("readServerForm", () => {
  it("reads the server as the core takes it: a kept secret has no value, a typed one has, seconds become milliseconds", () => {
    const { input, timeoutSeconds } = readServerForm(
      form([
        ["prefix", "crm"],
        ["url", "https://crm.example.com/mcp"],
        ["timeoutSeconds", "2,5"],
        ["enabled", "on"],
        ["headers.0.name", "Authorization"],
        ["headers.0.secret", "on"],
        ["headers.0.keep", "1"],
        ["headers.1.name", "X-Key"],
        ["headers.1.secret", "on"],
        ["headers.1.value", "typed"],
        ["headers.2.name", "X-Source"],
        ["headers.2.value", "bubblechat"],
      ]),
    );

    expect(timeoutSeconds).toBe("2,5");
    expect(input).toStrictEqual({
      prefix: "crm",
      url: "https://crm.example.com/mcp",
      timeoutMs: 2500,
      enabled: true,
      headers: [
        { name: "Authorization", secret: true },
        { name: "X-Key", secret: true, value: "typed" },
        { name: "X-Source", secret: false, value: "bubblechat" },
      ],
    });
  });

  it("leaves the time to the default when empty, sends a value the core refuses when it is not a number, and reads an absent switch as off", () => {
    expect(readServerForm(form([["timeoutSeconds", " "]])).input).toMatchObject({ timeoutMs: undefined, enabled: false, prefix: "", url: "" });
    expect(readServerForm(form([["timeoutSeconds", "soon"]])).input.timeoutMs).toBe(0);
  });
});

describe("echoOf", () => {
  it("hands back what was typed except the secrets' values: a typed or dropped secret comes back pending, a kept one as saved", () => {
    const posted = readServerForm(
      form([
        ["prefix", "crm"],
        ["url", "https://other.example.com/mcp"],
        ["headers.0.name", "A"],
        ["headers.0.secret", "on"],
        ["headers.0.keep", "1"],
        ["headers.1.name", "B"],
        ["headers.1.secret", "on"],
        ["headers.1.value", "typed-secret"],
        ["headers.2.name", "C"],
        ["headers.2.secret", "on"],
        ["headers.2.keep", "1"],
      ]),
    );
    const values = echoOf(posted, new Set([2]));

    expect(values.headers).toStrictEqual([
      { name: "A", secret: true },
      { name: "B", secret: true, pending: true },
      { name: "C", secret: true, pending: true },
    ]);
    expect(JSON.stringify(values)).not.toContain("typed-secret");
  });
});

describe("describeServerRefusal", () => {
  it("puts each code under its field with the server's own words, and the limit of servers in the form's message", () => {
    const refusal = describeServerRefusal(
      en,
      new InvalidInputError({ prefix: "duplicate", url: "blocked_address", timeoutMs: "invalid", servers: "too_many", "headers.1.value": "secrets_reentry_required" }),
    );

    expect(refusal?.errors).toStrictEqual({
      prefix: "Another MCP server of this bot already uses this prefix: choose another.",
      url: "The URL points to a private or internal address the instance does not allow.",
      timeoutSeconds: "Use a time from 1 to 20 seconds.",
      "headers.1.value": expect.stringContaining("Type its value again"),
    });
    expect(refusal?.form).toBe("A bot can have up to 5 MCP servers: delete one first.");
    expect([...(refusal?.reentry ?? [])]).toStrictEqual([1]);
  });

  it("is null for an error that is not a refusal of the fields, so the action rethrows it", () => {
    expect(describeServerRefusal(en, new Error("boom"))).toBeNull();
  });
});

describe("describeOptionsRefusal", () => {
  it("words each refusal of a tool row, once even when two codes say the same", () => {
    expect(describeOptionsRefusal(en, new InvalidInputError({ enabled: "stale", "fingerprint": "required" }))).toStrictEqual([
      "The tool changed since you loaded this page; review it again.",
    ]);
    expect(describeOptionsRefusal(en, new InvalidInputError({ enabled: "too_many_active", recordFields: "invalid" }))).toStrictEqual([
      "This bot already has 20 active tools, the maximum: turn another off first.",
      "A checked field is not in the tool's schema: reload the page and try again.",
    ]);
    expect(describeOptionsRefusal(en, new Error("boom"))).toBeNull();
  });
});

describe("readOptionsForm", () => {
  it("reads the tool, its switches, the checked fields and the fingerprint of the text the admin saw", () => {
    expect(
      readOptionsForm(form([["remoteName", "get-item"], ["fingerprint", "abc"], ["enabled", "on"], ["recordFields", "id"], ["recordFields", "name"]])),
    ).toStrictEqual({ remoteName: "get-item", options: { enabled: true, personalData: false, recordFields: ["id", "name"], fingerprint: "abc" } });
  });

  it("reads one more field than the core takes, so it can say too_many instead of looping over thousands", () => {
    const many = Array.from({ length: 50 }, (_, i): [string, string] => ["recordFields", `f${i}`]);
    expect(readOptionsForm(form(many)).options.recordFields).toHaveLength(21);
  });
});

const entry = (over: Partial<McpToolEntry> = {}): McpToolEntry => ({
  remoteName: "get-item",
  exposedName: "crm_get_item",
  description: "Gets an item",
  inputSchema: { type: "object", properties: { id: { type: "integer" }, tags: { type: "array" }, flag: { type: ["null", "boolean"] }, note: { type: "string" }, extra: {} } },
  fingerprint: "f1",
  supported: true,
  enabled: false,
  personalData: false,
  recordFields: [],
  ...over,
});

const exampleKeys = (schema: Record<string, unknown>) => Object.keys(JSON.parse(toolViews([entry({ inputSchema: schema })])[0]?.example ?? "{}") as object);

describe("toolViews", () => {
  it("builds the test's example from the top-level properties with an empty value of each type, and offers them for the log", () => {
    const [view] = toolViews([entry()]);
    expect(view?.properties).toStrictEqual(["id", "tags", "flag", "note", "extra"]);
    expect(JSON.parse(view?.example ?? "")).toStrictEqual({ id: 0, tags: [], flag: false, note: "", extra: "" });
  });

  it("offers at most the 20 properties the core lets the log keep, and an empty example for a schema with none", () => {
    const properties = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { type: "string" }]));
    expect(toolViews([entry({ inputSchema: { type: "object", properties } })])[0]?.properties).toHaveLength(20);
    expect(toolViews([entry({ inputSchema: { type: "object" } })])[0]).toMatchObject({ properties: [], example: "{}" });
  });

  it("carries the whole schema of every tool as indented JSON, and the text a changed tool had before only for that one", () => {
    const [plain, changed] = toolViews([
      entry(),
      entry({ remoteName: "other", previous: { description: "Old text", inputSchema: { type: "object", properties: { id: { type: "string" } } } } }),
    ]);
    expect(plain?.schema).toBe(JSON.stringify(entry().inputSchema, null, 2));
    expect(plain?.changed).toBeUndefined();
    expect(changed?.changed).toStrictEqual({
      before: { description: "Old text", schema: '{\n  "type": "object",\n  "properties": {\n    "id": {\n      "type": "string"\n    }\n  }\n}' },
    });
  });

  it("puts every required key in the test's example, even past the 20 the log may keep, and then the other properties up to 20", () => {
    const properties = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${String(i).padStart(2, "0")}`, { type: "string" }]));

    // One required key beyond the 20th, and one the schema never declared: both are in, and the rest fill up to 20.
    const some = exampleKeys({ type: "object", properties, required: ["p29", "ghost"] });
    expect(some).toHaveLength(20);
    expect(some.slice(0, 2)).toStrictEqual(["p29", "ghost"]);
    expect(some.slice(2)).toStrictEqual(Array.from({ length: 18 }, (_, i) => `p${String(i).padStart(2, "0")}`));

    // More required keys than the cap: all of them, and nothing else.
    const required = Array.from({ length: 22 }, (_, i) => `p${String(i).padStart(2, "0")}`);
    expect(exampleKeys({ type: "object", properties, required })).toStrictEqual(required);
  });
});

describe("codes", () => {
  it("words the webhooks' and the servers' codes, and any HTTP status with its number", () => {
    expect(mcpCodeText("mcp_error", en)).toBe("The server answered with an MCP error.");
    expect(mcpCodeText("timeout", en)).toBe("The server did not answer in time.");
    expect(mcpCodeText("http_503", en)).toBe("The server answered with status 503.");
    expect(mcpCodeText("something_new", en)).toBe("Error something_new.");
    expect(mcpCodeText("not_found", en)).toBe("The server no longer exists.");
  });

  it("cuts the names of a listing at ten and says how many more", () => {
    const names = Array.from({ length: 13 }, (_, i) => `t${i}`);
    const view = refreshViewOf(en, { ok: true, protocolVersion: "2026-07-28", serverName: "fake", serverVersion: "1.0", added: names, changed: [], removed: ["gone"] });
    expect(view).toMatchObject({ ok: true, server: "fake 1.0", added: { more: 3, names: names.slice(0, 10) }, removed: { more: 0, names: ["gone"] } });
    expect(refreshViewOf(en, { ok: false, code: "http_502" })).toStrictEqual({ ok: false, code: "http_502", text: "The server answered with status 502." });
  });
});

describe("testViewOf", () => {
  it("shows a result's text without the control and format characters that hide or reorder it, and keeps its line breaks and tabs", () => {
    const hidden = "ok\u202e gnirts\u200b\u0000\u0007 \u{E0041}end\r\n\tdone";
    expect(testViewOf(en, "en", { ok: true, durationMs: 5, preview: hidden }).preview).toBe("ok gnirts end\n\tdone");
    expect(testViewOf(en, "en", { ok: true, durationMs: 5, preview: "" }).preview).toBe("");
    expect(testViewOf(en, "en", { ok: false, code: "invalid_input", durationMs: 0 })).toMatchObject({ ok: false, preview: undefined, codeText: expect.stringContaining("does not fit the schema") });
  });
});
