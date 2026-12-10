import { KNOWLEDGE_LIMITS, listDocuments, type DocumentSummary } from "@/cores/knowledge";
import type { Scope } from "@/platform/domain";

/** A page of the core's list. */
const PAGE = 100;

/**
 * A bot holds at most KNOWLEDGE_LIMITS.documentsPerBot (200), so this is two pages; the cap only keeps a core that
 * never ends its pages from looping.
 */
const MAX_PAGES = Math.ceil(KNOWLEDGE_LIMITS.documentsPerBot / PAGE) + 2;

/** Every document of the bot, page by page until there is no next cursor. */
export async function readDocuments(scope: Scope, botId: string): Promise<DocumentSummary[]> {
  const documents: DocumentSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await listDocuments(scope, { botId, limit: PAGE, cursor });
    documents.push(...read.items);
    if (read.nextCursor === null) break;
    cursor = read.nextCursor;
  }
  return documents;
}
