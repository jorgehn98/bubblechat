import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { getByRefs, search } from "@/cores/catalogue";

import { catalogueTools } from "./catalogue";

vi.mock("@/cores/catalogue", () => ({ search: vi.fn<typeof search>(), getByRefs: vi.fn<typeof getByRefs>() }));

const turn = { conversationId: "c", clientId: "cl", botId: "b", appearanceId: "a", language: "en" };
const context = (signal: AbortSignal) => ({ ...turn, signal, turnId: "t", toolCallId: "tc" });

describe("the catalogue tools hand the tool's abort signal to the reads, so a cut call stops them", () => {
  const [searchTool, itemTool] = catalogueTools(turn, [{ label: "Name" }], null);

  it("search_catalogue", async () => {
    vi.mocked(search).mockResolvedValue({ total: 0, hasMore: false, rows: [] });
    const call = new AbortController();
    await searchTool!.run({ query: "bolt" }, context(call.signal));
    expect(vi.mocked(search)).toHaveBeenCalledWith("b", "bolt", expect.objectContaining({ abortSignal: call.signal }));
  });

  it("get_catalogue_item", async () => {
    vi.mocked(getByRefs).mockResolvedValue({ items: [{ reference: "A-1", found: false, suggestions: [], containing: [] }] });
    const call = new AbortController();
    await itemTool!.run({ references: ["A-1"] }, context(call.signal));
    expect(vi.mocked(getByRefs)).toHaveBeenCalledWith("b", ["A-1"], { columns: undefined, abortSignal: call.signal });
  });
});

const propertiesOf = (columns: Parameters<typeof catalogueTools>[1]) => {
  const tool = catalogueTools(turn, columns, "es")[0]!;
  return Object.keys((tool.inputSchema as unknown as { shape: Record<string, unknown> }).shape).toSorted();
};

describe("the parameters of search_catalogue follow the roles of the columns", () => {

  it("offers price limits and order only with a price column, and a category only with a category column", () => {
    expect(propertiesOf([{ label: "Nombre", inList: true }])).toEqual(["limit", "offset", "query"]);
    expect(propertiesOf([{ label: "PVP", inList: true, role: "price" }])).toEqual(["limit", "maxPrice", "minPrice", "offset", "query", "sort"]);
    expect(propertiesOf([{ label: "Familia", inList: true, role: "category" }])).toEqual(["category", "limit", "offset", "query"]);
  });

  it("passes the filters, the order and the page to the search, and an absent query as an empty one", async () => {
    vi.mocked(search).mockResolvedValue({ total: 0, hasMore: false, rows: [] });
    const [tool] = catalogueTools(turn, [{ label: "PVP", role: "price" }, { label: "Familia", role: "category" }], "es");
    const signal = new AbortController().signal;
    await tool!.run({ maxPrice: 50, sort: "price_asc", category: "lámparas", offset: 20 }, context(signal));
    expect(vi.mocked(search)).toHaveBeenLastCalledWith("b", "", {
      limit: undefined,
      offset: 20,
      minPrice: undefined,
      maxPrice: 50,
      sort: "price_asc",
      category: "lámparas",
      abortSignal: signal,
    });
  });

  it("says which columns a search lists and which one the prices come from", () => {
    const [tool] = catalogueTools(turn, [{ label: "Nombre", inList: true, role: "name" }, { label: "PVP", inList: true, role: "price" }, { label: "Peso" }], "es");
    expect(tool!.description).toMatch(/each with its reference code and "Nombre", "PVP";/);
    expect(tool!.description).toMatch(/Prices are read from "PVP"/);
    // A total that later tiers may raise, and facets of what was found, said as they are.
    expect(tool!.description).toMatch(/With totalIsMinimum more may match, and a later page can count more/);
    expect(tool!.description).toMatch(/facets: the commonest categories \(all, when listing\) and price range of the items this search found, not of every match when totalIsMinimum/);
    expect(tool!.description).not.toMatch(/"Peso"/);
  });

  it("sends part of a reference, such as a bare number, to the search and a complete one to the item", () => {
    const [searchTool, item] = catalogueTools(turn, [{ label: "Familia", inList: true, role: "category" }], "es");
    const query = (z.toJSONSchema(searchTool!.inputSchema as z.ZodType) as unknown as { properties: { query: { description: string } } }).properties.query.description;
    expect(query).toMatch(/or part of one, such as a bare number/);
    expect(searchTool!.description).toMatch(/For a complete reference, prefer get_catalogue_item/);
    expect(item!.description).toMatch(/For a name, keywords or part of a reference \(a bare number\), use search_catalogue/);
  });

  it("notes a lower-bound total and facets that leave categories out, and nothing when both are whole", async () => {
    const [tool] = catalogueTools(turn, [{ label: "Nombre", inList: true }], "es");
    const page = { total: 100, totalIsMinimum: true as const, hasMore: true, rows: [{ ref: "BN-1", values: { Nombre: "Vela" } }] };
    vi.mocked(search).mockResolvedValueOnce(page);
    const minimum = await tool!.run({ query: "vela" }, context(new AbortController().signal));
    expect(minimum.data).toEqual({ ...page, note: expect.stringMatching(/say «at least» that many\. This page is not a sample of the rest/) });
    const truncated = { total: 300, hasMore: true, rows: page.rows, facetsTruncated: true as const };
    vi.mocked(search).mockResolvedValueOnce(truncated);
    expect((await tool!.run({}, context(new AbortController().signal))).data).toEqual({ ...truncated, note: "facets list only the commonest categories: there are more." });
    const exact = { total: 1, hasMore: false, rows: page.rows };
    vi.mocked(search).mockResolvedValueOnce(exact);
    expect((await tool!.run({ query: "vela" }, context(new AbortController().signal))).data).toEqual(exact);
  });
});

describe("get_catalogue_item", () => {
  it("answers each reference asked for, says which ones do not exist and counts the ones found", async () => {
    vi.mocked(getByRefs).mockResolvedValue({
      items: [
        { reference: "A-1", found: true, row: { ref: "A-1", values: { Nombre: "Uno" } } },
        { reference: "A-9", found: false, suggestions: ["A-8"], containing: [] },
      ],
      unknownColumns: ["Color"],
    });
    const [, tool] = catalogueTools(turn, [{ label: "Nombre" }], "es");
    const result = await tool!.run({ references: ["A-1", "A-9"], columns: ["Nombre", "Color"] }, context(new AbortController().signal));
    expect(result).toEqual({
      data: {
        items: [
          { reference: "A-1", found: true, row: { ref: "A-1", values: { Nombre: "Uno" } } },
          { reference: "A-9", found: false, note: "This reference does not exist. otherReferences are different, similar references.", otherReferences: ["A-8"] },
        ],
        unknownColumns: ["Color"],
      },
      resultCount: 1,
    });
  });

  it("tells the references that contain the one asked for from the merely similar ones", async () => {
    vi.mocked(getByRefs).mockResolvedValue({ items: [{ reference: "4321", found: false, suggestions: ["CS-4321", "CS-4320"], containing: ["CS-4321"] }] });
    const [, tool] = catalogueTools(turn, [{ label: "Nombre" }], "es");
    const result = await tool!.run({ references: ["4321"] }, context(new AbortController().signal));
    expect(result.data).toEqual({
      items: [
        {
          reference: "4321",
          found: false,
          note: "No item has exactly this reference, but containingIt contain it: if the visitor wrote part of a reference, the item is probably one of them. otherReferences are different, similar references.",
          containingIt: ["CS-4321"],
          otherReferences: ["CS-4320"],
        },
      ],
    });
  });
});