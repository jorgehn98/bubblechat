import { listDocuments, type DocumentSummary } from "@/cores/knowledge";
import type { Scope } from "@/platform/domain";

/** A page of the core's list. */
const PAGE = 100;

/** Every document of the bot, page by page until there is no next cursor. */
export async function readDocuments(scope: Scope, botId: string): Promise<DocumentSummary[]> {
  const documents: DocumentSummary[] = [];
  let cursor: string | undefined;
  for (;;) {
    const read = await listDocuments(scope, { botId, limit: PAGE, cursor });
    documents.push(...read.items);
    if (read.nextCursor === null) break;
    cursor = read.nextCursor;
  }
  return documents;
}
