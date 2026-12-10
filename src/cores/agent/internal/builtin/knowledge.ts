import { z } from "zod";

import { search, type KnowledgeHit } from "@/cores/knowledge";

import type { AgentTool } from "../tools";
import type { BuiltinTurn } from "./types";

const MAX_QUERY_CHARS = 300;
/** What the schema takes before cutting the query to 300: a longer one is cut by the tool, not refused. */
const MAX_RAW_QUERY_CHARS = 2000;
const input = z.strictObject({
  query: z.string().trim().min(1).max(MAX_RAW_QUERY_CHARS).describe("The question or topic to look up, in the visitor's words (at most 300 characters)."),
});

const queryOf = (query: string) => query.slice(0, MAX_QUERY_CHARS).toWellFormed();

/**
 * The passages the model reads, in rank order and whole: the document, the section path and the page, with no id
 * and no score.
 */
export function passagesOf(hits: readonly KnowledgeHit[]) {
  return hits.map((hit) => ({
    document: hit.documentName,
    ...(hit.section.length > 0 ? { section: hit.section.join(" › ") } : {}),
    ...(hit.page === null ? {} : { page: hit.page }),
    content: hit.content,
  }));
}

/**
 * `search_knowledge`: the passages of the bot's documents that answer a question, searched by the bot and the
 * conversation of the session (the model names neither). The document name and the section come from the
 * client as much as the content does, so all of it goes inside the untrusted wrapper of the result (AGT-D8).
 */
export function knowledgeTools(turn: BuiltinTurn): AgentTool[] {
  return [
    {
      name: "search_knowledge",
      description:
        "Search the documents this business has given you (policies, guides, conditions, FAQs, manuals) for the passages that answer a question. Returns at most a few passages, each with its document, section and, for a PDF, page. Use it for what the business says or does; for references, prices or availability of items use search_catalogue and get_catalogue_item instead.",
      inputSchema: input,
      async run({ query }, { signal }) {
        const hits = await search(turn.botId, queryOf(query), { conversationId: turn.conversationId, abortSignal: signal });
        if (hits.length === 0) return { data: { results: [], note: "No passage of the documents matches." }, resultCount: 0 };
        return { data: { results: passagesOf(hits) }, resultCount: hits.length };
      },
      recordInput: ({ query }) => ({ query: queryOf(query) }),
    } satisfies AgentTool<typeof input>,
  ];
}
