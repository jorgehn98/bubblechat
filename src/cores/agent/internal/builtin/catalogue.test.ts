import { describe, expect, it } from "vitest";

import { catalogueTools } from "./catalogue";
import { quoted, quotedList } from "./quote";

// `models` refuses a tool whose description passes 2000 characters, and a refused tool fails every turn of the bot.
const MODELS_DESCRIPTION_LIMIT = 2000;
const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };

/** A label of what grows most when quoted: every character is escaped to two. */
const hostile = (index: number) => `${index}${'"\\'.repeat(40)}`;

describe("labels written by the client in a description", () => {
  it("never take a description past the limit of models, however many labels there are and however they escape", () => {
    for (const count of [1, 20, 21, 60]) {
      const columns = Array.from({ length: count }, (_, index) => ({ label: hostile(index) }));
      for (const tool of catalogueTools(turn, columns)) expect(tool.description.length).toBeLessThanOrEqual(MODELS_DESCRIPTION_LIMIT);
    }
  });

  it("says how many labels did not fit", () => {
    const list = quotedList(Array.from({ length: 60 }, (_, index) => hostile(index)));
    const left = /and (\d+) more$/.exec(list)?.[1];
    expect(Number(left)).toBeGreaterThan(40);
    expect(list.length).toBeLessThanOrEqual(800);
  });

  it("are each cut after escaping, and a lone surrogate is written as it can be sent", () => {
    expect(quoted('"'.repeat(60)).length).toBeLessThanOrEqual(80);
    expect(() => JSON.parse(quoted("a\ud800b"))).not.toThrow();
    expect(quoted("a\ud800b")).not.toMatch(/\\ud800/i);
  });
});
