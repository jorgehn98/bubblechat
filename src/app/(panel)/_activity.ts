import { ConversationsStoreError, listConversations } from "@/cores/conversations";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;

/** What the lists count the conversations of: one client, one bot or one appearance. */
export type ActivityFilter = { clientId: string } | { botId: string } | { appearanceId: string };

/**
 * How many conversations had a message in the last 30 days, for the lists' "30 días" column.
 * The count is the core's own `total`, so the scope still decides what is counted. A failed
 * read is null, which the cell shows as the missing-value dash instead of a false zero.
 */
export async function conversationsLast30Days(scope: Scope, filter: ActivityFilter, now = new Date()): Promise<number | null> {
  const from = new Date(now.getTime() - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  try {
    return (await listConversations(scope, { ...filter, from, limit: 1 })).total;
  } catch (error) {
    if (error instanceof ConversationsStoreError || error instanceof InvalidInputError) {
      console.error(`Counting recent conversations failed: ${safeErrorCode(error)}`);
      return null;
    }
    throw error;
  }
}