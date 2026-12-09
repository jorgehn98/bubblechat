import { z } from "zod";

import { search } from "@/cores/knowledge";

import type { AgentTool } from "../tools";
import type { BuiltinTurn } from "./types";

const MAX_QUERY_CHARS = 300;

const input = z.strictObject({
  query: z.string().trim().min(1).max(MAX_QUERY_CHARS).describe("The question or topic to look up, in the visitor's words."),
});

/**
 * `search_knowledge`: the passages of the bot's documents that answer a question, searched by the bot and the
 * conversation of the session (the model names neither). The document name and the section come from the
 * client as much as the content does, so all of it goes inside the untrusted wrapper of the result (AGT-D8);
 * no id and no score is handed to the model.
 */
export function knowledgeTools(turn: BuiltinTurn): AgentTool[] {
  return [
    {
      name: "search_knowledge",
      description:
        "Search the documents this business has given you (policies, guides, conditions, FAQs, manuals) for the passages that answer a question. Returns at most a few passages, each with its document, section and, for a PDF, page. Use it for what the business says or does; for references, prices or availability of items use search_catalogue and get_catalogue_item instead.",
      inputSchema: input,
      async run({ query }) {
        const hits = await search(turn.botId, query, { conversationId: turn.conversationId });
        if (hits.length === 0) return { data: { results: [], note: "No passage of the documents matches." }, resultCount: 0 };
        const results = hits.map((hit) => ({
          document: hit.documentName,
          ...(hit.section.length > 0 ? { section: hit.section.join(" › ") } : {}),
          ...(hit.page === null ? {} : { page: hit.page }),
          content: hit.content,
        }));
        return { data: { results }, resultCount: hits.length };
      },
      recordInput: ({ query }) => ({ query }),
    } satisfies AgentTool<typeof input>,
  ];
}
