import { z } from "zod";

import { getByRefs, search, type CatalogueLanguage } from "@/cores/catalogue";

import type { AgentTool } from "../tools";
import { quoted, quotedList } from "./quote";
import type { BuiltinTurn } from "./types";

const MAX_QUERY_CHARS = 200;
/** Items a page of search_catalogue may hold; the next page is asked for with `offset`. */
const MAX_PAGE = 50;
/** References one call of get_catalogue_item may ask for; more take another call. */
const MAX_REFERENCES = 50;
const MAX_COLUMNS = 60;
const LANGUAGE_NAME: Record<CatalogueLanguage, string> = { es: "Spanish", en: "English" };

/** What the model reads with a page of a search whose total is a lower bound (a model said «more than 100 of brand X» of a first page that happened to be of one brand). */
const MINIMUM_TOTAL_NOTE =
  "total is only the matches counted so far: say «at least» that many. This page is not a sample of the rest: do not describe the other matches (their brand, category or price) from it.";

/** What the model reads when the rows found have more categories than the facets list. */
const TRUNCATED_FACETS_NOTE = "facets list only the commonest categories: there are more.";

/**
 * A reference that is not in the catalogue. The references that contain it are told apart from the merely similar
 * ones: for a bare number («4321»), `CS-4321` is the item the visitor means, and a note that called every suggestion
 * «not the one asked for» made a model say so of it.
 */
function notFound({ reference, suggestions, containing }: { reference: string; suggestions: string[]; containing: string[] }) {
  const others = suggestions.filter((suggestion) => !containing.includes(suggestion));
  return {
    reference,
    found: false,
    note:
      containing.length > 0
        ? "No item has exactly this reference, but containingIt contain it: if the visitor wrote part of a reference, the item is probably one of them. otherReferences are different, similar references."
        : "This reference does not exist. otherReferences are different, similar references.",
    ...(containing.length > 0 ? { containingIt: containing } : {}),
    otherReferences: others,
  };
}

/** A visible column of the catalogue as `catalogue.agentStatus` describes it. */
export interface ToolColumn {
  label: string;
  inList?: boolean;
  role?: "name" | "price" | "category";
}

const itemInput = z.strictObject({
  references: z
    .array(z.string().trim().min(1).max(MAX_QUERY_CHARS))
    .min(1)
    .max(MAX_REFERENCES)
    .describe("The complete reference codes of the items, as the visitor wrote them or a search returned them."),
  columns: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(MAX_COLUMNS)
    .optional()
    .describe("Only these columns, by label, for instance to compare a few attributes of several items. Leave it out to get every column."),
});

/**
 * The catalogue tools of a bot, read from `catalogue` by the bot of the session: the model never names a bot.
 * `columns` are the agent-visible ones, whose labels the client wrote; the listed ones are what a search shows of each
 * item, and the price and category roles add the filters (CAT-D19), so a catalogue without them offers none. `language`
 * is the catalogue's, guessed by `catalogue`, or null when unclear: the query must be in the catalogue's language, not
 * the visitor's, or a Spanish catalogue answers an English query with nothing and the model retries. The descriptions
 * and schemas depend only on the columns, so they stay the same across the turns of a conversation (prompt caching).
 */
export function catalogueTools(turn: BuiltinTurn, columns: readonly ToolColumn[], language: CatalogueLanguage | null): AgentTool[] {
  const [written, queryIn] =
    language === null ? ["in one language, which its column labels show", "that language"] : [`in ${LANGUAGE_NAME[language]}`, LANGUAGE_NAME[language]];
  const queryLanguage = ` The catalogue is written ${written}: write the query in ${queryIn}, translating the visitor's words, even when the visitor writes in another language. Reference codes stay as written.`;
  const listed = columns.filter((column) => column.inList).map((column) => column.label);
  const price = columns.find((column) => column.role === "price");
  const category = columns.find((column) => column.role === "category");
  const shown = listed.length > 0 ? `its reference code and ${quotedList(listed)}` : "its reference code";
  const priceText = price
    ? ` Prices are read from ${quoted(price.label)}, and an item without one is left out by minPrice and maxPrice. Put price limits and order («under 50», «the cheapest») in minPrice, maxPrice and sort, not in the query.`
    : "";
  // The description is near the 2,000 characters `models` takes with 60 long labels: what facetsTruncated means goes in the result's note.
  const facetsText =
    price || category ? " facets: the commonest categories (all, when listing) and price range of the items this search found, not of every match when totalIsMinimum." : "";

  const searchInput = z.strictObject({
    query: z
      .string()
      .trim()
      .max(MAX_QUERY_CHARS)
      .optional()
      .describe(
        "A reference code exactly as written (or part of one, such as a bare number), or the few words that name what the visitor wants (product, type, colour, size…), not a whole sentence, in the language of the catalogue (translate the visitor's words if they wrote in another language). Leave it out to list items by the other parameters alone.",
      ),
    ...(price
      ? {
          minPrice: z.number().nonnegative().optional().describe("Only items that cost at least this."),
          maxPrice: z.number().nonnegative().optional().describe("Only items that cost at most this."),
          sort: z.enum(["relevance", "price_asc", "price_desc"]).optional().describe("Order of the items: by relevance (the default), or by price, cheapest or dearest first."),
        }
      : {}),
    ...(category
      ? { category: z.string().trim().min(1).max(MAX_QUERY_CHARS).optional().describe(`Only items whose ${quoted(category.label)} contains this.`) }
      : {}),
    limit: z.number().int().min(1).max(MAX_PAGE).optional().describe("Items per page, 20 by default."),
    offset: z.number().int().nonnegative().optional().describe("Items to skip, to read the next page."),
  });
  type SearchInput = z.infer<typeof searchInput> & { minPrice?: number; maxPrice?: number; sort?: "relevance" | "price_asc" | "price_desc"; category?: string };

  return [
    {
      name: "search_catalogue",
      description:
        "Search this business's catalogue (products, services or other items) by reference, name or keywords. Returns a page of the matching items, each with " +
        shown +
        "; total counts the matches found and hasMore says if another page follows (use offset). With totalIsMinimum more may match, and a later page can count more. get_catalogue_item gives every column of an item." +
        priceText +
        facetsText +
        queryLanguage +
        " When nothing matches, missingWords lists the words of the query that occur nowhere in the catalogue: change or drop those. Use it before telling the visitor that an item exists, what it costs or whether it is available. For a complete reference, prefer get_catalogue_item.",
      inputSchema: searchInput,
      async run(input, { signal }) {
        const { query, limit, offset, minPrice, maxPrice, sort, category: inCategory } = input as SearchInput;
        const result = await search(turn.botId, query ?? "", { limit, offset, minPrice, maxPrice, sort, category: inCategory, abortSignal: signal });
        const notes = [...(result.totalIsMinimum ? [MINIMUM_TOTAL_NOTE] : []), ...(result.facetsTruncated ? [TRUNCATED_FACETS_NOTE] : [])];
        return { data: notes.length > 0 ? { ...result, note: notes.join(" ") } : result, resultCount: result.rows.length };
      },
      recordInput: (input) => input,
    } satisfies AgentTool<typeof searchInput>,
    {
      name: "get_catalogue_item",
      description:
        "Look up catalogue items by their complete reference codes and get every column of each, or only the columns asked for." +
        (columns.length > 0 ? ` Each item has a reference code and these columns: ${quotedList(columns.map((column) => column.label))}.` : "") +
        " A reference that does not exist has found false, containingIt (references that contain it: probably the item meant, if the visitor wrote part of one) and otherReferences (similar references that are NOT the one asked for: never present them as the requested item). For a name, keywords or part of a reference (a bare number), use search_catalogue.",
      inputSchema: itemInput,
      async run({ references, columns: wanted }, { signal }) {
        const { items, unknownColumns } = await getByRefs(turn.botId, references, { columns: wanted, abortSignal: signal });
        const data = items.map((item) => (item.found ? { reference: item.reference, found: true, row: item.row } : notFound(item)));
        return { data: { items: data, ...(unknownColumns ? { unknownColumns } : {}) }, resultCount: items.filter((item) => item.found).length };
      },
      recordInput: ({ references, columns: wanted }) => ({ references, ...(wanted ? { columns: wanted } : {}) }),
    } satisfies AgentTool<typeof itemInput>,
  ];
}