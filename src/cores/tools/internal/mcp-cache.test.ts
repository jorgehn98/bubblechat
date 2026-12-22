import { describe, expect, it } from "vitest";

import type { McpToolEntry } from "./contract";
import { canonicalJson, depthOf, exposedNameOf, fingerprintOf, mergeTools, printable, readTool, usableRemoteName, visibleText, type ReadTool } from "./mcp-cache";

const objectSchema = { type: "object", properties: { a: { type: "string" } } };

describe("fingerprintOf", () => {
  it("is the SHA-256 of the canonical JSON, whatever the order of the keys", () => {
    // sha256sum of {"description":"d","inputSchema":{"properties":{"a":{"type":"string"}},"type":"object"}}
    const expected = "5760f5aa3e9d313a7551322e5293a87e9f7f8f1cea3b1e5b300c843b6e37bd10";
    expect(fingerprintOf("d", objectSchema)).toBe(expected);
    expect(fingerprintOf("d", { properties: { a: { type: "string" } }, type: "object" })).toBe(expected);
  });

  it("changes with the description and with the schema", () => {
    const base = fingerprintOf("d", objectSchema);
    expect(fingerprintOf("d2", objectSchema)).not.toBe(base);
    expect(fingerprintOf("d", { ...objectSchema, required: ["a"] })).not.toBe(base);
    // Array order is content: only object keys are sorted.
    expect(canonicalJson({ b: [2, 1], a: null })).toBe('{"a":null,"b":[2,1]}');
  });
});

describe("depthOf", () => {
  it("counts the nesting of objects and arrays, the root as 1, and stops at the cap", () => {
    expect(depthOf("x", 6)).toBe(0);
    expect(depthOf({}, 6)).toBe(1);
    expect(depthOf({ a: { b: [1] } }, 6)).toBe(3);
    expect(depthOf(JSON.parse("[".repeat(5000) + "]".repeat(5000)), 6)).toBe(7);
  });
});

describe("exposedNameOf and usableRemoteName", () => {
  it("lowercases, turns anything outside a-z0-9_ into an underscore and cuts at 64", () => {
    expect(exposedNameOf("crm", "Get-Customer.v2")).toBe("crm_get_customer_v2");
    expect(exposedNameOf("crm", "ñandú")).toBe("crm__and_");
    expect(exposedNameOf("crm", "x".repeat(100))).toHaveLength(64);
    expect(exposedNameOf("crm", "x".repeat(100)).startsWith("crm_xxx")).toBe(true);
  });

  it("refuses a remote name that cannot be stored", () => {
    expect(usableRemoteName("search")).toBe(true);
    expect([usableRemoteName(""), usableRemoteName("a".repeat(129)), usableRemoteName("a\0b"), usableRemoteName("a\ud800")]).toEqual([false, false, false, false]);
  });
});

describe("visibleText", () => {
  it("drops what hides or reorders text (controls, format, tags, variation selectors, blank fillers), keeps line breaks and tabs and turns CRLF into LF", () => {
    expect(visibleText("a\u202eb\u200bc\0\u0007\u{E0041}\uFE01\u2800\u3164\u2028d\r\n\te")).toBe("abcd\n\te");
  });

  it("leaves the emoji presentation selector and ordinary text alone, and makes a lone surrogate whole", () => {
    expect(visibleText("ok ❤\uFE0F ñ")).toBe("ok ❤\uFE0F ñ");
    expect(visibleText("x\ud800y")).toBe("x\ufffdy");
  });
});

describe("printable", () => {
  it("drops control characters, cuts at 100 and gives null for nothing", () => {
    expect(printable("  fake\u0007-mcp\n ")).toBe("fake-mcp");
    expect(printable("x".repeat(150))).toHaveLength(100);
    expect(printable("\u0000\u0001")).toBeNull();
    expect(printable(undefined)).toBeNull();
  });
});

describe("text with a very long run of spaces", () => {
  // The refresh cleans a server's text in the main process: it must take linear time. A second is the bar, the real cost a few milliseconds.
  const spaces = " ".repeat(250_000);

  it.each([
    ["between two words", `a${spaces}b`, "a"],
    ["before a line end", `a${spaces}\nb`, "a"],
    ["alone", spaces, "n"],
  ])("is cleaned in linear time: %s", (_, text, description) => {
    const started = performance.now();
    expect(readTool({ name: "n", description: text, inputSchema: objectSchema }).description).toBe(description);
    expect(readTool({ name: "n", title: text, inputSchema: objectSchema }).description).toBe(description);
    expect(printable(text)).toBe(description === "n" ? null : description);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("readTool: text a reader cannot see", () => {
  const tag = String.fromCodePoint(0xe0041, 0xe0042);
  const hidden = `${tag}\u200b\u202e\u0007`;

  it("strips controls (but not a newline or a tab) and format characters from the description and the title, before cutting and fingerprinting", () => {
    const read = readTool({ name: "n", description: `Look up${hidden} the order\n\tnow${tag}`, title: `Orders${hidden}`, inputSchema: objectSchema });
    expect(read.description).toBe("Look up the order\n\tnow");
    expect(read.title).toBe("Orders");
    // What was approved is what the model reads: the same visible text is the same tool.
    expect(read.fingerprint).toBe(readTool({ name: "n", description: "Look up the order\n\tnow", inputSchema: objectSchema }).fingerprint);
    // The cut counts visible characters only.
    expect(readTool({ name: "n", description: `${"a\u200b".repeat(1500)}`, inputSchema: objectSchema }).description).toHaveLength(1500);
  });

  it("falls to the title, then to the name, when the description is only hidden text", () => {
    expect(readTool({ name: "n", description: hidden, title: "Title", inputSchema: objectSchema }).description).toBe("Title");
    expect(readTool({ name: "n", description: hidden, title: hidden, inputSchema: objectSchema }).description).toBe("n");
  });

  it.each([
    ["a tag character in a value", { type: "object", description: `Look up${tag}` }],
    ["a zero-width character in a property name", { type: "object", properties: { [`na\u200bme`]: { type: "string" } } }],
    ["a bidi control in an enum", { type: "object", properties: { kind: { enum: ["a", "b\u202e"] } } }],
    ["a control character in a nested value", { type: "object", properties: { x: { type: "string", default: "a\u0007" } } }],
    ["a NUL in a value", { type: "object", description: "a\0b" }],
    ["a lone surrogate in a value", { type: "object", description: "a\ud800b" }],
    ["a lone surrogate in a key", { type: "object", properties: { "a\ud800": {} } }],
  ])("leaves a tool whose schema has %s unsupported", (_, inputSchema) => {
    expect(readTool({ name: "n", description: "d", inputSchema })).toMatchObject({ supported: false, reason: "invalid_schema", inputSchema: { type: "object" } });
  });

  it.each([
    ["a variation selector", "\uFE00"],
    ["the last of the first variation selectors", "\uFE0E"],
    ["a supplementary variation selector", String.fromCodePoint(0xe0100)],
    ["the combining grapheme joiner", "\u034F"],
    ["a Hangul filler", "\u115F\u1160"],
    ["the Hangul filler U+3164", "\u3164"],
    ["the halfwidth Hangul filler", "\uFFA0"],
    ["a blank Braille pattern", "\u2800"],
    ["a Mongolian variation selector", "\u180B\u180D"],
    ["an unassigned code point of the tag block", String.fromCodePoint(0xe0002)],
    ["the line separator", "\u2028"],
    ["the paragraph separator", "\u2029"],
  ])("strips %s from a description and refuses it in a schema", (_, hiddenText) => {
    expect(readTool({ name: "n", description: `Look${hiddenText} up`, inputSchema: objectSchema }).description).toBe("Look up");
    expect(readTool({ name: "n", description: "d", inputSchema: { type: "object", description: `a${hiddenText}b` } })).toMatchObject({ supported: false, reason: "invalid_schema" });
    expect(readTool({ name: "n", description: "d", inputSchema: { type: "object", properties: { [`a${hiddenText}`]: {} } } })).toMatchObject({ supported: false, reason: "invalid_schema" });
    expect(usableRemoteName(`a${hiddenText}b`)).toBe(false);
  });

  it("keeps the emoji presentation selector, and strips the joiners (security over typography in a tool description)", () => {
    expect(readTool({ name: "n", description: "Heart \u2764\uFE0F ok", inputSchema: objectSchema }).description).toBe("Heart \u2764\uFE0F ok");
    expect(readTool({ name: "n", description: "a\u200Db\u200Cc", inputSchema: objectSchema }).description).toBe("abc");
    expect(readTool({ name: "n", description: "d", inputSchema: { type: "object", description: "a\u200Db" } })).toMatchObject({ supported: false, reason: "invalid_schema" });
  });

  it("accepts a carriage return in a schema string, as it does a newline and a tab", () => {
    const schema = { type: "object", description: "line one\r\nline two\r\n\tdone", properties: { a: { type: "string", description: "x\ry" } } };
    expect(readTool({ name: "n", description: "d", inputSchema: schema })).toMatchObject({ supported: true, inputSchema: schema });
  });

  it("makes line ends \\n in a description, so that CRLF and LF are the same text and the same fingerprint", () => {
    const crlf = readTool({ name: "n", description: "one\r\ntwo\rthree", inputSchema: objectSchema });
    expect(crlf.description).toBe("one\ntwo\nthree");
    expect(crlf.fingerprint).toBe(readTool({ name: "n", description: "one\ntwo\nthree", inputSchema: objectSchema }).fingerprint);
  });

  it("collapses three or more line ends to two, also when the blank lines hold spaces, before cutting and fingerprinting", () => {
    expect(readTool({ name: "n", description: "a\n\nb\n\n\n\n\nc\r\n\r\n\r\nd\n \n\t\n \ne", inputSchema: objectSchema }).description).toBe("a\n\nb\n\nc\n\nd\n\ne");
    // Nothing is pushed past the cut by blank lines: 5,000 of them are two.
    const padded = readTool({ name: "n", description: `look${"\n".repeat(5000)}up`, inputSchema: objectSchema });
    expect(padded.description).toBe("look\n\nup");
    expect(padded.fingerprint).toBe(readTool({ name: "n", description: "look\n\nup", inputSchema: objectSchema }).fingerprint);
    // Lines that only hold Unicode spaces are blank as well.
    for (const space of ["\u00a0", "\u2003", "\u3000"]) {
      expect(readTool({ name: "n", description: `look${`${space}\n`.repeat(900)}up`, inputSchema: objectSchema }).description).toBe("look\n\nup");
    }
  });

  it("accepts visible text that only looks like an escape, and newlines and tabs in a schema", () => {
    const schema = { type: "object", description: "Write \\u0000 and \\ud800 literally\n\tdone", properties: { "ñandú": { type: "string" } } };
    expect(readTool({ name: "n", description: "d", inputSchema: schema })).toMatchObject({ supported: true, inputSchema: schema });
  });

  it("leaves a tool whose remote name has invisible characters out of the cache", () => {
    expect([usableRemoteName("look\u200bup"), usableRemoteName(`a${tag}`), usableRemoteName("look_up")]).toEqual([false, false, true]);
  });
});

describe("readTool", () => {
  it("takes the description, else the title, else the name, and trims it", () => {
    expect(readTool({ name: "n", description: "  d  ", title: "t", inputSchema: objectSchema }).description).toBe("d");
    expect(readTool({ name: "n", title: " t ", inputSchema: objectSchema }).description).toBe("t");
    expect(readTool({ name: "n", description: "   ", inputSchema: objectSchema }).description).toBe("n");
  });

  it("cuts the description to 2,000 characters without leaving half of an emoji, and drops NUL", () => {
    expect(readTool({ name: "n", description: "a".repeat(5000), inputSchema: objectSchema }).description).toHaveLength(2000);
    const cut = readTool({ name: "n", description: `${"a".repeat(1999)}😀tail`, inputSchema: objectSchema }).description;
    expect(cut).toBe("a".repeat(1999));
    expect(readTool({ name: "n", description: "a\0b", inputSchema: objectSchema }).description).toBe("ab");
  });

  it("keeps a schema as it is when its root is an object and it is within the limits", () => {
    const read = readTool({ name: "n", description: "d", inputSchema: objectSchema });
    expect(read).toMatchObject({ supported: true, inputSchema: objectSchema, fingerprint: fingerprintOf("d", objectSchema) });
    expect(read.reason).toBeUndefined();
  });

  it.each([
    ["a root that is not an object", { type: "string" }, "invalid_schema"],
    ["a root without a type", { properties: {} }, "invalid_schema"],
    ["a NUL in the schema", { type: "object", description: "a\0b" }, "invalid_schema"],
    ["a lone surrogate in the schema", { type: "object", description: "a\ud800b" }, "invalid_schema"],
    ["more than 16 KiB", { type: "object", description: "x".repeat(16 * 1024) }, "schema_too_large"],
    ["a nesting of 7", { type: "object", a: { b: { c: { d: { e: { f: { g: "x" } } } } } } }, "schema_too_large"],
    ["a nesting far beyond any limit", { type: "object", deep: JSON.parse("[".repeat(20_000) + "]".repeat(20_000)) }, "schema_too_large"],
  ])("leaves a tool with %s unsupported and keeps no schema", (_, inputSchema, reason) => {
    const read = readTool({ name: "n", description: "d", inputSchema });
    expect(read).toMatchObject({ supported: false, reason, inputSchema: { type: "object" } });
  });

  it("accepts a nesting of 6 and exactly 16 KiB", () => {
    expect(readTool({ name: "n", description: "d", inputSchema: { type: "object", a: { b: { c: { d: { e: { f: "x" } } } } } } }).supported).toBe(true);
    const base = JSON.stringify({ type: "object", description: "" }).length;
    const exact = { type: "object", description: "x".repeat(16 * 1024 - base) };
    expect(Buffer.byteLength(JSON.stringify(exact))).toBe(16 * 1024);
    expect(readTool({ name: "n", description: "d", inputSchema: exact }).supported).toBe(true);
  });
});

// --------------------------------------------------------------------------- mergeTools

const read = (remoteName: string, over: Partial<ReadTool> = {}): ReadTool => ({
  remoteName,
  description: `${remoteName} tool`,
  inputSchema: { type: "object", properties: { a: {}, b: {} } },
  fingerprint: `fp-${remoteName}`,
  supported: true,
  ...over,
});

const cached = (remoteName: string, over: Partial<McpToolEntry> = {}): McpToolEntry => ({
  remoteName,
  exposedName: `crm_${remoteName}`,
  description: `${remoteName} tool`,
  inputSchema: { type: "object", properties: { a: {}, b: {} } },
  fingerprint: `fp-${remoteName}`,
  supported: true,
  enabled: false,
  personalData: false,
  recordFields: [],
  ...over,
});

const merge = (previous: McpToolEntry[], listing: ReadTool[], taken: string[] = []) => mergeTools(previous, listing, "crm", new Set(taken));

describe("mergeTools", () => {
  it("adds a new tool disabled, with no options, and lists the tools in remoteName order", () => {
    const merged = merge([], [read("zeta"), read("alpha")]);
    expect(merged.tools.map((tool) => [tool.remoteName, tool.exposedName, tool.enabled, tool.personalData, tool.recordFields])).toEqual([
      ["alpha", "crm_alpha", false, false, []],
      ["zeta", "crm_zeta", false, false, []],
    ]);
    expect(merged).toMatchObject({ added: ["alpha", "zeta"], changed: [], removed: [], disabled: 0 });
  });

  it("drops a tool that disappeared and says so, enabled or not", () => {
    const merged = merge([cached("kept", { enabled: true }), cached("gone", { enabled: true }), cached("gone2")], [read("kept")]);
    expect(merged.tools.map((tool) => tool.remoteName)).toEqual(["kept"]);
    expect(merged.removed).toEqual(["gone", "gone2"]);
    expect(merged.tools[0]?.enabled).toBe(true);
  });

  it("keeps the options of a tool whose fingerprint is the same", () => {
    const old = cached("t", { enabled: true, personalData: true, recordFields: ["a"] });
    const merged = merge([old], [read("t")]);
    expect(merged.tools[0]).toMatchObject({ enabled: true, personalData: true, recordFields: ["a"] });
    expect(merged).toMatchObject({ changed: [], disabled: 0 });
    expect(merged.tools[0]?.previous).toBeUndefined();
  });

  it("disables an enabled tool whose fingerprint changed and keeps the old text and schema in previous", () => {
    const old = cached("t", { enabled: true, personalData: true, recordFields: ["a", "gone"], description: "old text", inputSchema: { type: "object", properties: { a: {} } } });
    const merged = merge([old], [read("t", { fingerprint: "fp-new", description: "new text" })]);
    expect(merged.tools[0]).toMatchObject({
      enabled: false,
      personalData: true,
      description: "new text",
      fingerprint: "fp-new",
      // Only the properties the new schema still has.
      recordFields: ["a"],
      previous: { description: "old text", inputSchema: { type: "object", properties: { a: {} } } },
    });
    expect(merged).toMatchObject({ changed: ["t"], disabled: 1 });
  });

  it("updates a disabled tool whose fingerprint changed without counting it as disabled", () => {
    const merged = merge([cached("t", { description: "old text" })], [read("t", { fingerprint: "fp-new", description: "new text" })]);
    expect(merged.tools[0]).toMatchObject({ enabled: false, description: "new text" });
    expect(merged.tools[0]?.previous).toBeUndefined();
    expect(merged).toMatchObject({ changed: ["t"], disabled: 0 });
  });

  it("keeps a previous text until the admin enables the tool again", () => {
    const old = cached("t", { previous: { description: "older", inputSchema: { type: "object" } } });
    expect(merge([old], [read("t")]).tools[0]?.previous).toEqual({ description: "older", inputSchema: { type: "object" } });
  });

  it("marks a tool that collides with a taken name unsupported, disables it and says why", () => {
    const merged = merge([cached("search_knowledge", { enabled: true, exposedName: "crm_search_knowledge" })], [read("search_knowledge")], ["crm_search_knowledge"]);
    expect(merged.tools[0]).toMatchObject({ supported: false, reason: "name_conflict", enabled: false });
    expect(merged.disabled).toBe(1);
  });

  it("gives a name to the first tool in remoteName order and marks the one that normalizes to the same name", () => {
    // "Get-Item" sorts before "get_item" (uppercase first): both are crm_get_item.
    const merged = merge([], [read("get_item"), read("Get-Item")]);
    expect(merged.tools.map((tool) => [tool.remoteName, tool.exposedName, tool.supported, tool.reason])).toEqual([
      ["Get-Item", "crm_get_item", true, undefined],
      ["get_item", "crm_get_item", false, "name_conflict"],
    ]);
  });

  it("keeps the reason of a tool that is unsupported for its schema, and its fingerprint", () => {
    const merged = merge([], [read("big", { supported: false, reason: "schema_too_large", inputSchema: { type: "object" } })]);
    expect(merged.tools[0]).toMatchObject({ supported: false, reason: "schema_too_large", fingerprint: "fp-big" });
  });

  it("disables an enabled tool that stops being supported, with no change of content", () => {
    const merged = merge([cached("t", { enabled: true })], [read("t", { supported: false, reason: "invalid_schema" })]);
    expect(merged.tools[0]).toMatchObject({ enabled: false, supported: false, reason: "invalid_schema" });
    expect(merged.tools[0]?.previous).toBeUndefined();
    expect(merged).toMatchObject({ changed: [], disabled: 1 });
  });

  it("makes a tool that collided and does not any more supported again, but off", () => {
    const old = cached("t", { supported: false, reason: "name_conflict" });
    expect(merge([old], [read("t")]).tools[0]).toMatchObject({ supported: true, enabled: false });
  });
});