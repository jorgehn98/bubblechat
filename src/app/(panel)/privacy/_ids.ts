import { isUuid } from "@/platform/domain";

/** The most ids of each kind one request carries: the cores' own bound for a person's data. */
export const MAX_IDS = 200;

export type SubjectSelection = { leadIds: string[]; conversationIds: string[] };

const idsOf = (formData: FormData, name: string): string[] | null => {
  const values = formData.getAll(name);
  if (values.length > MAX_IDS) return null;
  const ids: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || !isUuid(value)) return null;
    ids.push(value.toLowerCase());
  }
  return [...new Set(ids)];
};

/**
 * The leads and conversations a request names (`leadIds` and `conversationIds`, repeated), or null when
 * there are none, one is not a uuid or there are more than 200 of a kind. A request value is only a
 * claim: the cores check them again, and an admin scope is what lets them read anything.
 */
export function readSelection(formData: FormData): SubjectSelection | null {
  const leadIds = idsOf(formData, "leadIds");
  const conversationIds = idsOf(formData, "conversationIds");
  if (leadIds === null || conversationIds === null || leadIds.length + conversationIds.length === 0) return null;
  return { leadIds, conversationIds };
}
