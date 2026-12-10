import { describe, expect, it } from "vitest";

import type { KnowledgeHit } from "@/cores/knowledge";

import { passagesOf } from "./knowledge";

const hit = (index: number, content: string, extra: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  documentId: `id-${index}`,
  documentName: "Guide",
  section: ["Guide", `Part ${index}`],
  page: null,
  content,
  score: 1 / (index + 1),
  ...extra,
});

describe("the passages the model gets", () => {
  it("are whole and carry no ids or scores", () => {
    expect(passagesOf([hit(0, "First."), hit(1, "Second.", { page: 3 })])).toEqual([
      { document: "Guide", section: "Guide › Part 0", content: "First." },
      { document: "Guide", section: "Guide › Part 1", page: 3, content: "Second." },
    ]);
  });

  it("keep a long passage whole", () => {
    const content = "z".repeat(50_000);
    expect(passagesOf([hit(0, content)])).toEqual([{ document: "Guide", section: "Guide › Part 0", content }]);
  });
});
