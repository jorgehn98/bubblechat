import { describe, expect, it } from "vitest";

import { diffPrompt } from "./_diff";

describe("version prompt diff", () => {
  it("marks identical prompts as unchanged, including empty text", () => {
    expect(diffPrompt("same", "same")).toEqual({ lines: [{ kind: "same", text: "same" }], fallback: false });
    expect(diffPrompt("", "")).toEqual({ lines: [], fallback: false });
  });

  it("reports only additions, only removals and both around common lines", () => {
    expect(diffPrompt("a", "a\nb")).toMatchObject({
      fallback: false,
      lines: [
        { kind: "same", text: "a" },
        { kind: "added", text: "b" },
      ],
    });
    expect(diffPrompt("a\nb", "a")).toMatchObject({
      fallback: false,
      lines: [
        { kind: "same", text: "a" },
        { kind: "removed", text: "b" },
      ],
    });
    const changed = diffPrompt("first\nold\nlast", "first\nnew\nlast");
    expect(changed.fallback).toBe(false);
    expect(changed.lines).toEqual([
      { kind: "same", text: "first" },
      { kind: "removed", text: "old" },
      { kind: "added", text: "new" },
      { kind: "same", text: "last" },
    ]);
  });

  it("treats CRLF and bare CR as line breaks and keeps empty lines and HTML-like text as data", () => {
    const diff = diffPrompt("a\r\nb\r", "a\r\nc\r");
    expect(diff.fallback).toBe(false);
    expect(diff.lines).toContainEqual({ kind: "same", text: "a" });
    expect(diff.lines).toContainEqual({ kind: "removed", text: "b" });
    expect(diff.lines).toContainEqual({ kind: "added", text: "c" });
    const html = diffPrompt("<b>old</b>", "<b>new</b>");
    expect(html.lines).toContainEqual({ kind: "removed", text: "<b>old</b>" });
    expect(html.lines).toContainEqual({ kind: "added", text: "<b>new</b>" });
  });

  it("handles a 200000-character single-line prompt quickly without splitting it into character diffs", () => {
    const before = "x".repeat(200_000);
    const after = `${"x".repeat(199_999)}y`;
    const started = Date.now();
    const diff = diffPrompt(before, after);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(diff.fallback).toBe(false);
    expect(diff.lines).toEqual([
      { kind: "removed", text: before },
      { kind: "added", text: after },
    ]);
  });

  it("falls back to a removed block and an added block when the changed middle is too large", () => {
    const before = Array.from({ length: 2000 }, (_, i) => `old ${i}`).join("\n");
    const after = Array.from({ length: 2000 }, (_, i) => `new ${i}`).join("\n");
    const started = Date.now();
    const diff = diffPrompt(before, after);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(diff.fallback).toBe(true);
    expect(diff.lines.slice(0, 2000).every((line) => line.kind === "removed")).toBe(true);
    expect(diff.lines.slice(2000).every((line) => line.kind === "added")).toBe(true);
    expect(diff.lines).toHaveLength(4000);
  });
});
