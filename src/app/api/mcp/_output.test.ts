import { describe, expect, it } from "vitest";

import { cutLists, fittedPage, fittedTranscript } from "./_output";

const LIMIT = 64 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** `count` entries of about 1 KB each, told apart by their position. */
const entries = (count: number, size = 1000) => Array.from({ length: count }, (_, index) => ({ index, text: "x".repeat(size) }));
const indexes = (list: Array<{ index: number }>) => list.map((entry) => entry.index);
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index);

describe("cutLists", () => {
  it("leaves an output that fits as it is", () => {
    expect(cutLists({ month: "m", list: entries(3) }, ["list"])).toEqual({ month: "m", list: entries(3), truncated: false });
  });

  it("keeps as much of the start of a large list as fits", () => {
    const list = entries(200);
    const result = cutLists({ month: "m", list }, ["list"]);
    expect(result).toMatchObject({ month: "m", truncated: true });
    expect(bytes(result)).toBeLessThanOrEqual(LIMIT);
    expect(indexes(result.list)).toEqual(upTo(result.list.length));
    expect(bytes({ ...result, list: list.slice(0, result.list.length + 1) })).toBeGreaterThan(LIMIT);
  });

  it("empties the first list before it cuts the second, and leaves the second alone when the first is enough", () => {
    const both = cutLists({ first: entries(30), second: entries(100) }, ["first", "second"]);
    expect(both.first).toEqual([]);
    expect(both.second.length).toBeGreaterThan(50);
    expect(both.second.length).toBeLessThan(100);
    expect(bytes(both)).toBeLessThanOrEqual(LIMIT);

    const one = cutLists({ first: entries(40), second: entries(40) }, ["first", "second"]);
    expect(one.second).toHaveLength(40);
    expect(one.first.length).toBeGreaterThan(0);
    expect(one.first.length).toBeLessThan(40);
    expect(bytes(one)).toBeLessThanOrEqual(LIMIT);
  });

  it("leaves out an entry that is too big on its own, never a part of it", () => {
    expect(cutLists({ list: entries(1, LIMIT) }, ["list"])).toEqual({ list: [], truncated: true });
  });
});

/** A core's read: a cursor says after which entry the page ends. */
const reader = (all: Array<{ index: number; text: string }>) => async (limit: number) => ({
  items: all.slice(0, limit),
  nextCursor: all.length > limit ? `after-${limit - 1}` : null,
  total: all.length,
});

describe("fittedPage", () => {
  it("reads again with the size that fits, so the cursor is the one of what it returns", async () => {
    const page = await fittedPage(50, reader(entries(100, 2000)));
    expect(page.truncated).toBe(true);
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.nextCursor).toBe(`after-${page.items.length - 1}`);
    expect(bytes(page)).toBeLessThanOrEqual(LIMIT);
  });

  it("answers an empty truncated page for an entry too big on its own, with the cursor past it", async () => {
    const all = [...entries(1, LIMIT), ...entries(2, 10)];
    expect(await fittedPage(50, reader(all))).toEqual({ items: [], nextCursor: "after-0", total: 3, truncated: true });
  });
});

const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
const message = (second: number, size = 10) => ({ at: at(second), text: "m".repeat(size) });
const call = (second: number, index: number) => ({ at: at(second), index, input: "i".repeat(200) });

describe("fittedTranscript", () => {
  it("drops the oldest messages with the calls before the oldest one kept", () => {
    // 300 calls before the second message and 50 after it: only these fit with the two newest messages.
    const toolCalls = [...upTo(300).map((index) => call(1, index)), ...upTo(50).map((index) => call(11, 300 + index))];
    const result = fittedTranscript({ messages: [message(0), message(10), message(20)], toolCalls, truncated: false });
    expect(result.truncated).toBe(true);
    expect(result.messages).toEqual([message(10), message(20)]);
    expect(indexes(result.toolCalls)).toEqual(upTo(50).map((index) => 300 + index));
    expect(bytes(result)).toBeLessThanOrEqual(LIMIT);
  });

  it("keeps the newest message and its newest calls when they are too many by themselves", () => {
    const toolCalls = upTo(1000).map((index) => call(1, index));
    const result = fittedTranscript({ messages: [message(0)], toolCalls, truncated: false });
    expect(result.truncated).toBe(true);
    expect(result.messages).toEqual([message(0)]);
    expect(result.toolCalls.length).toBeGreaterThan(100);
    expect(result.toolCalls.at(-1)).toEqual(toolCalls.at(-1));
    expect(indexes(result.toolCalls)).toEqual(upTo(1000).slice(1000 - result.toolCalls.length));
    expect(bytes(result)).toBeLessThanOrEqual(LIMIT);
  });

  it("leaves out a newest message that does not fit at all", () => {
    const result = fittedTranscript({ messages: [message(0), message(10, LIMIT)], toolCalls: [call(11, 0)], truncated: false });
    expect(result).toMatchObject({ messages: [], truncated: true });
    expect(bytes(result)).toBeLessThanOrEqual(LIMIT);
  });
});
