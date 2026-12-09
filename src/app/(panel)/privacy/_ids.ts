import { uuidListSchema } from "@/platform/domain";

/** The most ids of each kind one request carries: the cores' own bound for a person's data. */
export const MAX_IDS = 200;

export type SubjectSelection = { leadIds: string[]; conversationIds: string[] };

const idsSchema = uuidListSchema(MAX_IDS);

/** The ids posted under `name`, without repeats; null when one is not a uuid (or a file) or there are too many. */
const idsOf = (formData: FormData, name: string): string[] | null => {
  const parsed = idsSchema.safeParse(formData.getAll(name));
  return parsed.success ? parsed.data : null;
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
