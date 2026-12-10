import { z } from "zod";

import { getByRef, search, type CatalogueLanguage } from "@/cores/catalogue";

import type { AgentTool } from "../tools";
import { quotedList } from "./quote";
import type { BuiltinTurn } from "./types";

const MAX_QUERY_CHARS = 200;
const LANGUAGE_NAME: Record<CatalogueLanguage, string> = { es: "Spanish", en: "English" };

const searchInput = z.strictObject({
  query: z.string().trim().min(1).max(MAX_QUERY_CHARS).describe(
    "What the visitor is looking for: a reference code exactly as written, or a name or keywords in the language of the catalogue (translate the visitor's words if they wrote in another language).",
  ),
});

const itemInput = z.strictObject({
  reference: z.string().trim().min(1).max(MAX_QUERY_CHARS).describe("The reference code of one item, exactly as the visitor wrote it."),
});

/**
 * The catalogue tools of a bot, read from `catalogue` by the bot of the session: the model never names a bot.
 * `columns` are the agent-visible ones, whose labels the client wrote. `language` is the catalogue's, guessed by
 * `catalogue`, or null when unclear: the query must be in the catalogue's language, not the visitor's, or a Spanish
 * catalogue answers an English query with nothing and the model retries.
 */
export function catalogueTools(turn: BuiltinTurn, columns: ReadonlyArray<{ label: string }>, language: CatalogueLanguage | null): AgentTool[] {
  const [written, queryIn] =
    language === null ? ["in one language, which its column labels show", "that language"] : [`in ${LANGUAGE_NAME[language]}`, LANGUAGE_NAME[language]];
  const queryLanguage = ` The catalogue is written ${written}: write the query in ${queryIn}, translating the visitor's words, even when the visitor writes in another language. Reference codes stay as written.`;
  const visible = columns.length > 0 ? ` Each item has a reference code and these columns: ${quotedList(columns.map((column) => column.label))}.` : "";
  return [
    {
      name: "search_catalogue",
      description:
        "Search the catalogue of this business (its products, services or other items) by reference, name or keywords." +
        visible +
        queryLanguage +
        " Returns the best matches, at most 8, and how many were found. Use it before telling the visitor that an item exists, what it costs or whether it is available. If the visitor gave an exact reference, prefer get_catalogue_item.",
      inputSchema: searchInput,
      async run({ query }, { signal }) {
        const { total, rows } = await search(turn.botId, query, { abortSignal: signal });
        return { data: { total, rows }, resultCount: rows.length };
      },
      recordInput: ({ query }) => ({ query }),
    } satisfies AgentTool<typeof searchInput>,
    {
      name: "get_catalogue_item",
      description:
        "Look up one catalogue item by its exact reference code. Returns the item. If that reference does not exist, it returns found false and otherReferences: similar references that are NOT the one asked for, so never present any of them as the requested item. Use search_catalogue when the visitor gave a name or keywords instead of a reference.",
      inputSchema: itemInput,
      async run({ reference }, { signal }) {
        const result = await getByRef(turn.botId, reference, { abortSignal: signal });
        if (result.found) return { data: { found: true, row: result.row }, resultCount: 1 };
        return {
          data: { found: false, note: "The reference asked for does not exist. otherReferences are different, similar references.", otherReferences: result.suggestions },
          resultCount: 0,
        };
      },
      recordInput: ({ reference }) => ({ reference }),
    } satisfies AgentTool<typeof itemInput>,
  ];
}
