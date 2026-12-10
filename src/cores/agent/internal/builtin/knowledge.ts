import { z } from "zod";

import { search, type KnowledgeHit } from "@/cores/knowledge";

import type { AgentTool } from "../tools";
import type { BuiltinTurn } from "./types";

const MAX_QUERY_CHARS = 300;
/** What the schema takes before cutting the query to 300: a longer one is cut by the tool, not refused. */
const MAX_RAW_QUERY_CHARS = 2000;
/**
 * The most characters the passages of one call add up to once serialized. The wrapper allows 8000 and adds its
 * own keys (about 60), so this leaves room and a result never reaches the cut-JSON form of AGT-D8; it also leaves
 * the turn's 16 000 for more than one search.
 */
const MAX_DATA_CHARS = 7000;
/** A last passage is cut to fit only if that leaves at least this much of its content. */
const MIN_USEFUL_CHARS = 300;

const input = z.strictObject({
  query: z.string().trim().min(1).max(MAX_RAW_QUERY_CHARS).describe("The question or topic to look up, in the visitor's words (at most 300 characters)."),
});

const queryOf = (query: string) => query.slice(0, MAX_QUERY_CHARS).toWellFormed();

interface Passage {
  document: string;
  section?: string;
  page?: number;
  content: string;
}

const dataOf = (results: readonly Passage[], omitted: number) => (omitted > 0 ? { results, omitted } : { results });
const sizeOf = (results: readonly Passage[], omitted: number) => JSON.stringify(dataOf(results, omitted)).length;

/**
 * The passages the model reads, in rank order, as many as fit in `MAX_DATA_CHARS` once serialized (escaping
 * counts). The first that does not fit has its content cut if at least 300 characters of it stay, and is
 * dropped otherwise; the ones after it are dropped. `omitted` says how many were left out. No id and no score
 * is handed to the model.
 */
export function fitPassages(hits: readonly KnowledgeHit[]): { data: unknown; returned: number } {
  const passages: Passage[] = hits.map((hit) => ({
    document: hit.documentName,
    ...(hit.section.length > 0 ? { section: hit.section.join(" › ") } : {}),
    ...(hit.page === null ? {} : { page: hit.page }),
    content: hit.content,
  }));
  const kept: Passage[] = [];
  for (const [index, passage] of passages.entries()) {
    // Counting the passages after this one as omitted, as they would be if it did not fit.
    if (sizeOf([...kept, passage], passages.length - index - 1) <= MAX_DATA_CHARS) {
      kept.push(passage);
      continue;
    }
    const left = passages.length - index - 1;
    const fits = (content: string) => sizeOf([...kept, { ...passage, content }], left) <= MAX_DATA_CHARS;
    // Shrinking by a twentieth each time keeps the loop short and loses at most that much more than needed.
    let cut = passage.content;
    while (cut !== "" && !fits(`${cut}…`)) cut = cut.slice(0, Math.floor(cut.length * 0.95));
    cut = cut.toWellFormed();
    if (cut.length >= MIN_USEFUL_CHARS) kept.push({ ...passage, content: `${cut}…` });
    break;
  }
  return { data: dataOf(kept, passages.length - kept.length), returned: kept.length };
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
        const { data, returned } = fitPassages(hits);
        return { data, resultCount: returned };
      },
      recordInput: ({ query }) => ({ query: queryOf(query) }),
    } satisfies AgentTool<typeof input>,
  ];
}
