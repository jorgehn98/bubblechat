import { describe, expect, it } from "vitest";
import { z } from "zod";

import { catalogueTools } from "./catalogue";
import { quoted, quotedList } from "./quote";

// `models` refuses a tool whose description passes 2000 characters, and a refused tool fails every turn of the bot.
const MODELS_DESCRIPTION_LIMIT = 2000;
const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };

/** A label of what grows most when quoted: every character is escaped to two. */
const hostile = (index: number) => `${index}${'"\\'.repeat(40)}`;

const searchOf = (language: Parameters<typeof catalogueTools>[2]) => {
  const tool = catalogueTools(turn, [{ label: "Nombre" }], language).find((entry) => entry.name === "search_catalogue")!;
  const query = (z.toJSONSchema(tool.inputSchema as z.ZodType) as unknown as { properties: { query: { description: string } } }).properties.query.description;
  return { description: tool.description, query };
};

describe("the language the query of search_catalogue is written in", () => {
  it("is the catalogue's when it is known, whatever language the visitor writes in", () => {
    expect(searchOf("es").description).toMatch(/written in Spanish.*query in Spanish, translating the visitor's words.*another language/);
    expect(searchOf("en").description).toMatch(/written in English.*query in English, translating the visitor's words.*another language/);
    expect(searchOf("es").description).not.toMatch(/English/);
  });

  it("is told to be the one the column labels show when the catalogue's language is not known", () => {
    const { description } = searchOf(null);
    expect(description).toMatch(/column labels.*query in that language, translating the visitor's words/);
    expect(description).not.toMatch(/Spanish|English/);
  });

  it("is not contradicted by the query field: codes stay as written, words are in the catalogue's language", () => {
    for (const language of ["es", "en", null] as const) {
      expect(searchOf(language).query).toMatch(/reference code exactly as written.*language of the catalogue/);
      expect(searchOf(language).query).not.toMatch(/as they wrote it/);
    }
  });
});

describe("labels written by the client in a description", () => {
  it("never take a description past the limit of models, however many labels there are and however they escape", () => {
    for (const count of [1, 20, 21, 60]) {
      // Every column listed, and the price and category ones named too: the longest descriptions there can be.
      const columns = Array.from({ length: count }, (_, index) => ({ label: hostile(index), inList: true, ...(index === 0 ? { role: "price" as const } : index === 1 ? { role: "category" as const } : {}) }));
      for (const tool of catalogueTools(turn, columns, "es")) expect(tool.description.length).toBeLessThanOrEqual(MODELS_DESCRIPTION_LIMIT);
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
