import { z } from "zod";

import { isUuid } from "./errors";

/**
 * A list of at most `max` uuids, read without repeats and in lower case: a malformed id is
 * `invalid` and a longer list `too_many`. For the commands that take the ids of what a person's
 * rights request names.
 */
export function uuidListSchema(max: number) {
  return z
    .array(z.string().refine(isUuid, "invalid"), "invalid")
    .max(max, "too_many")
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);
}
