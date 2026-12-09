import { describe, expect, it } from "vitest";

import type { McpToolEntry } from "@/cores/tools";
import { InvalidInputError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import {
  connectionOf,
  countsQuery,
  describeServerRefusal,
  echoOf,
  isRefreshCode,
  isToolProblem,
  listedCounts,
  mcpCodeText,
  problemOf,
  readOptionsForm,
  readServerForm,
  removedNames,
  removedQuery,
  testViewOf,
  toolRows,
} from "./_form";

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

describe("problemOf", () => {
  it("names the refusal of a tool save by the most important code, and a missing fingerprint is a stale page", () => {
    expect(problemOf(new InvalidInputError({ enabled: "stale", fingerprint: "required" }))).toBe("stale");
    expect(problemOf(new InvalidInputError({ fingerprint: "required" }))).toBe("stale");
    expect(problemOf(new InvalidInputError({ enabled: "too_many_active", recordFields: "invalid" }))).toBe("too_many_active");
    expect(problemOf(new InvalidInputError({ enabled: "unsupported" }))).toBe("unsupported");
    expect(problemOf(new InvalidInputError({ recordFields: "invalid" }))).toBe("record_invalid");
    expect(problemOf(new InvalidInputError({ recordFields: "too_many" }))).toBe("record_too_many");
  });

  it("is null for an error that is not a refusal the page words, so the action rethrows it", () => {
    expect(problemOf(new Error("boom"))).toBeNull();
    expect(problemOf(new InvalidInputError({ something: "else" }))).toBeNull();
  });

  it("only lets a query value through when the dictionary has words for it", () => {
    expect(isToolProblem(en, "stale")).toBe(true);
    expect(isToolProblem(en, "constructor")).toBe(false);
    expect(isToolProblem(en, undefined)).toBe(false);
  });
});

describe("readOptionsForm", () => {
  it("reads the tool, its switches, the checked fields and the fingerprint of the text the admin saw", () => {
    expect(
      readOptionsForm(form([["remoteName", "get-item"], ["fingerprint", "abc"], ["enabled", "on"], ["recordFields", "id"], ["recordFields", "name"]])),
    ).toStrictEqual({ remoteName: "get-item", options: { enabled: true, personalData: false, recordFields: ["id", "name"], fingerprint: "abc" } });
  });

  it("reads what the template's forms post: a switch and a checkbox are `1`, and absent is off", () => {
    expect(readOptionsForm(form([["remoteName", "t"], ["enabled", "1"], ["personalData", "1"], ["fingerprint", "f"]])).options).toMatchObject({ enabled: true, personalData: true });
    expect(readOptionsForm(form([["remoteName", "t"], ["fingerprint", "f"]])).options).toMatchObject({ enabled: false, personalData: false });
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

const exampleKeys = (schema: Record<string, unknown>) => Object.keys(JSON.parse(toolRows(en, [entry({ inputSchema: schema })])[0]?.exampleInput ?? "{}") as object);

describe("toolRows", () => {
  it("builds the test's example from the top-level properties with an empty value of each type, and offers them for the log", () => {
    const [row] = toolRows(en, [entry()]);
    expect(row?.properties).toStrictEqual(["id", "tags", "flag", "note", "extra"]);
    expect(JSON.parse(row?.exampleInput ?? "")).toStrictEqual({ id: 0, tags: [], flag: false, note: "", extra: "" });
  });

  it("offers at most the 20 properties the core lets the log keep, and an empty example for a schema with none", () => {
    const properties = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { type: "string" }]));
    expect(toolRows(en, [entry({ inputSchema: { type: "object", properties } })])[0]?.properties).toHaveLength(20);
    expect(toolRows(en, [entry({ inputSchema: { type: "object" } })])[0]).toMatchObject({ properties: [], exampleInput: "{}" });
  });

  it("carries the whole schema and the fingerprint of every tool, and what a changed tool was only for that one", () => {
    const [plain, changed] = toolRows(en, [
      entry({ enabled: true }),
      entry({ remoteName: "other", fingerprint: "f2", previous: { description: "Old text", inputSchema: { type: "object", properties: { id: { type: "string" } } } } }),
    ]);
    expect(plain).toMatchObject({ state: "active", fingerprint: "f1", inputSchema: JSON.stringify(entry().inputSchema, null, 2) });
    expect(plain).not.toHaveProperty("change");
    expect(changed).toMatchObject({
      state: "changed",
      fingerprint: "f2",
      change: {
        before: { description: "Old text", inputSchema: '{\n  "type": "object",\n  "properties": {\n    "id": {\n      "type": "string"\n    }\n  }\n}' },
        after: { description: "Gets an item", inputSchema: JSON.stringify(entry().inputSchema, null, 2) },
      },
    });
  });

  it("carries the server's own title for a tool when it has one", () => {
    const [titled, plain] = toolRows(en, [entry({ title: "Get an item" }), entry()]);
    expect(titled).toMatchObject({ title: "Get an item" });
    expect(plain?.title).toBeUndefined();
  });

  it("says why a tool is not supported, in words, and a tool that is off or on by its switch", () => {
    const [off, clash] = toolRows(en, [entry(), entry({ remoteName: "x", supported: false, reason: "name_conflict" })]);
    expect(off?.state).toBe("off");
    expect(clash).toMatchObject({ state: "unsupported", reason: { code: "name_conflict", text: expect.stringContaining("already taken") } });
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

  it("carries at most ten names a refresh removed in the query, and reads them back as text, cut to a name's size", () => {
    const names = Array.from({ length: 13 }, (_, i) => `t${i}, odd & name`);
    const back = removedNames(new URLSearchParams(removedQuery(names)).getAll("removed"));
    expect(back).toStrictEqual(names.slice(0, 10).map((name) => name));
    expect(removedNames(undefined)).toStrictEqual([]);
    expect(removedNames(["a", "", "b"])).toStrictEqual(["a", "b"]);
    expect(removedNames("x".repeat(500))[0]).toHaveLength(128);
    expect(removedQuery(["a b", "c&d"])).toBe("removed=a%20b&removed=c%26d");
  });

  it("drops a name the core would not store as a tool's name: reordering or hidden characters, too long, empty", () => {
    const hidden = ["evil\u202eelif", "zero\u200bwidth", "tag\u{E0041}", "sel\uFE01", "nul\0", "line\u2028break", "lone\ud800"];
    expect(removedNames(["ok_tool", ...hidden, "also-ok"])).toStrictEqual(["ok_tool", "also-ok"]);
  });

  it("shows a name once, however many times the query repeats it, and at most ten names", () => {
    expect(removedNames(["a", "a", "b", "a"])).toStrictEqual(["a", "b"]);
    expect(removedNames(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(10);
  });

  it("reads the counts of a listing only as four whole numbers", () => {
    expect(listedCounts(countsQuery({ total: 7, added: 2, changed: 1, removed: 12 }).slice("counts=".length))).toStrictEqual({ total: 7, added: 2, changed: 1, removed: 12 });
    for (const bad of [undefined, "", "1.2.3", "1.2.3.x", "1.2.3.4.5", "-1.0.0.0", "99999.0.0.0", "1.2.3.<b>"]) expect(listedCounts(bad)).toBeNull();
  });

  it("lets through only a code the panel has words for, or an HTTP status, as a listing's failure", () => {
    for (const code of ["internal", "server_changed", "timeout", "blocked_address", "mcp_error", "http_502"]) expect(isRefreshCode(en, code)).toBe(true);
    for (const code of ["http", "other", "constructor", "__proto__", "http_5", "<b>x</b>", "", undefined]) expect(isRefreshCode(en, code)).toBe(false);
  });
});

describe("connectionOf", () => {
  const server = {
    url: "https://mcp.example.com/mcp",
    protocolVersion: "2026-07-28",
    serverName: "Inventory",
    serverVersion: "2.4.1",
    refreshedAt: new Date("2026-12-01T10:00:00Z"),
    lastErrorCode: null,
    lastErrorAt: null,
    tools: [{ enabled: true }, { enabled: false }, { enabled: false }],
  } as never;

  it("says never, connected with what the listing found, or failed with the error and the list it kept", () => {
    expect(connectionOf(en, "en", { ...(server as object), protocolVersion: null, refreshedAt: null, tools: [] } as never)).toStrictEqual({ status: "never" });
    expect(connectionOf(en, "en", server)).toMatchObject({ status: "connected", listed: { protocol: "2026-07-28", server: "Inventory 2.4.1", summary: "1 of 3 tools on" } });
    const failed = connectionOf(en, "en", { ...(server as object), lastErrorCode: "timeout", lastErrorAt: new Date("2026-12-02T09:30:00Z") } as never);
    expect(failed).toMatchObject({ status: "failed", listed: { protocol: "2026-07-28" }, error: { code: "timeout", text: "The server did not answer in time." } });
  });
});

describe("testViewOf", () => {
  it("shows a result's text without the control and format characters that hide or reorder it, and keeps its line breaks and tabs", () => {
    const hidden = "ok\u202e gnirts\u200b\u0000\u0007 \u{E0041}end\r\n\tdone";
    expect(testViewOf(en, "en", { ok: true, durationMs: 5, preview: hidden }).preview).toBe("ok gnirts end\n\tdone");
    expect(testViewOf(en, "en", { ok: true, durationMs: 5, preview: "" }).preview).toBe("");
    // The core's own list of hidden text, not a narrower one: variation selectors, separators and blank fillers go too.
    expect(testViewOf(en, "en", { ok: true, durationMs: 5, preview: "a\uFE01b\u2028c\u2800d\u3164e" }).preview).toBe("abcde");
    expect(testViewOf(en, "en", { ok: false, code: "invalid_input", durationMs: 0 })).toMatchObject({ ok: false, preview: undefined, codeText: expect.stringContaining("does not fit the schema") });
  });
});
