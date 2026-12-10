import { listRows, similarRows, type CatalogueRow } from "@/cores/catalogue";
import { InvalidCursorError, type Page } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { PAGE_SIZE } from "./_query";

/**
 * One page of rows. A cursor that does not decode (edited, or from another search) starts again
 * from the first page and is not echoed back. A search that finds nothing on the first page falls
 * back to the rows closest to it (typos, partial references), which the page says are not matches.
 */
export async function loadRows(scope: Scope, botId: string, search: string | undefined, cursor: string | undefined) {
  const read = (at: string | undefined): Promise<Page<CatalogueRow>> => listRows(scope, { botId, search, cursor: at, limit: PAGE_SIZE });
  let at = cursor;
  let page: Page<CatalogueRow>;
  try {
    page = await read(at);
  } catch (error) {
    if (!(error instanceof InvalidCursorError)) throw error;
    at = undefined;
    page = await read(undefined);
  }
  if (search !== undefined && at === undefined && page.items.length === 0) {
    const similar = await similarRows(scope, { botId, search });
    if (similar.length > 0) return { page: { items: similar, nextCursor: null, total: similar.length }, cursor: at, similar: true };
  }
  return { page, cursor: at, similar: false };
}
