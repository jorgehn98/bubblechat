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

/** A plain label of `length` characters: «3 lll…». */
const plain = (length: number) => (index: number) => `${index} ${"l".repeat(length)}`.slice(0, length);

/** How many of the plain labels («3 lll…») a description quotes. */
const listedIn = (description: string) => (description.match(/"\d+ l+"/g) ?? []).length;

describe("labels written by the client in a description", () => {
  it("never take a description past the limit of models, however many labels there are, how long and however they escape", () => {
    // Plain long labels too: with them the list is longest once quoted (a hostile one is cut to 80 characters).
    for (const label of [hostile, plain(40), plain(60), plain(70)]) {
      for (const count of [1, 13, 20, 21, 60]) {
        for (const language of ["es", "en", null] as const) {
          // Every column listed, and the price and category ones named too: the longest descriptions there can be.
          const columns = Array.from({ length: count }, (_, index) => ({ label: label(index), inList: true, ...(index === 0 ? { role: "price" as const } : index === 1 ? { role: "category" as const } : {}) }));
          for (const tool of catalogueTools(turn, columns, language)) {
            expect(tool.description.length).toBeLessThanOrEqual(MODELS_DESCRIPTION_LIMIT);
            // A list cut short says so.
            expect(tool.description).toMatch(count > 20 ? / and \d+ more|\d+ columns/ : /./);
          }
        }
      }
    }
  });

  it("gives the list what the rest of the description leaves, not a fixed share", () => {
    const columns = Array.from({ length: 20 }, (_, index) => ({ label: `${index} ${"l".repeat(57)}`, inList: true }));
    const [search, item] = catalogueTools(turn, columns, null);
    // Without price or category, more of the 20 long labels fit than with them, and both stay within the limit.
    const withRoles = catalogueTools(turn, columns.map((column, index) => (index === 0 ? { ...column, role: "price" as const } : column)), null)[0]!;
    expect(listedIn(search!.description)).toBeGreaterThan(listedIn(withRoles.description));
    expect(search!.description.length).toBeGreaterThan(MODELS_DESCRIPTION_LIMIT - 70);
    expect(item!.description.length).toBeLessThanOrEqual(MODELS_DESCRIPTION_LIMIT);
  });

  it("says how many labels did not fit", () => {
    const list = quotedList(Array.from({ length: 60 }, (_, index) => hostile(index)), 800);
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
