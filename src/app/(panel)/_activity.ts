import { ConversationsStoreError, countConversations, type CountConversationsInput } from "@/cores/conversations";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;

export type Activity = Record<string, number>;

/**
 * Conversations with a message in the last 30 days (the instant itself, not its day) per client,
 * bot or appearance, for the lists' "30 días" column: one grouped read per page. A failed read is
 * null, which the cells show as the missing-value dash instead of a false zero. `count` and `now`
 * are the seams of the test.
 */
export function conversationsLast30Days(
  scope: Scope,
  input: Omit<CountConversationsInput, "since">,
  { count = countConversations, now = new Date() }: { count?: typeof countConversations; now?: Date } = {},
): Promise<Activity | null> {
  return countedConversations(scope, { ...input, since: new Date(now.getTime() - WINDOW_DAYS * DAY_MS) }, { count });
}

/** The same read since any instant (the money screens count the month's), with the same null when it fails. */
export async function countedConversations(
  scope: Scope,
  input: CountConversationsInput,
  { count = countConversations }: { count?: typeof countConversations } = {},
): Promise<Activity | null> {
  try {
    return await count(scope, input);
  } catch (error) {
    if (error instanceof ConversationsStoreError || error instanceof InvalidInputError) {
      console.error(`Counting recent conversations failed: ${safeErrorCode(error)}`);
      return null;
    }
    throw error;
  }
}

/** One group's figure: its count (0 when the read found none), or null when the read failed. */
export const activityOf = (activity: Activity | null, id: string): number | null => (activity === null ? null : Object.hasOwn(activity, id) ? (activity[id] as number) : 0);