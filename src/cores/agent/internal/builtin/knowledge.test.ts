import { describe, expect, it } from "vitest";

import type { KnowledgeHit } from "@/cores/knowledge";

import { fitPassages } from "./knowledge";

const hit = (index: number, content: string, extra: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  documentId: `id-${index}`,
  documentName: "Guide",
  section: ["Guide", `Part ${index}`],
  page: null,
  content,
  score: 1 / (index + 1),
  ...extra,
});
const size = (data: unknown) => JSON.stringify(data).length;

describe("the passages the model gets", () => {
  it("are all of them, whole and without ids or scores, when they fit", () => {
    const { data, returned } = fitPassages([hit(0, "First."), hit(1, "Second.", { page: 3 })]);
    expect(returned).toBe(2);
    expect(data).toEqual({
      results: [
        { document: "Guide", section: "Guide › Part 0", content: "First." },
        { document: "Guide", section: "Guide › Part 1", page: 3, content: "Second." },
      ],
    });
  });

  it("stop at the budget in rank order, with the last one cut if enough of it stays, and say how many were left out", () => {
    const { data, returned } = fitPassages(Array.from({ length: 6 }, (_, index) => hit(index, `p${index} ${"a".repeat(1990)}`)));
    const { results, omitted } = data as { results: Array<{ content: string }>; omitted: number };
    expect(size(data)).toBeLessThanOrEqual(7000);
    expect(returned).toBe(results.length);
    expect(results.length + omitted).toBe(6);
    expect(results.slice(0, 3).map((passage) => passage.content.length)).toEqual([1993, 1993, 1993]);
    expect(results.at(-1)!.content.endsWith("…")).toBe(true);
    expect(results.at(-1)!.content.length).toBeGreaterThanOrEqual(300);
  });

  it("drop the one that does not fit when too little of it would stay", () => {
    const { data, returned } = fitPassages(Array.from({ length: 5 }, (_, index) => hit(index, "a".repeat(2200))));
    const { results, omitted } = data as { results: Array<{ content: string }>; omitted: number };
    expect(returned).toBe(3);
    expect(omitted).toBe(2);
    expect(results.every((passage) => passage.content === "a".repeat(2200))).toBe(true);
  });

  it("count the escaping of quotes and backslashes, which doubles them", () => {
    const { data } = fitPassages(Array.from({ length: 6 }, (_, index) => hit(index, '"\\'.repeat(1000))));
    expect(size(data)).toBeLessThanOrEqual(7000);
  });

  it("keep a single huge passage, cut, rather than nothing", () => {
    const { data, returned } = fitPassages([hit(0, "z".repeat(50_000))]);
    expect(returned).toBe(1);
    expect(size(data)).toBeLessThanOrEqual(7000);
  });
});
