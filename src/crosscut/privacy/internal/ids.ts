import { z } from "zod";

/** What the admin confirmed: the ids of the leads and of the conversations of one person. Each core checks the format and the bound (200). */
export const subjectIdsSchema = z.strictObject({
  leadIds: z.array(z.string().max(64), "invalid").max(200, "too_many"),
  conversationIds: z.array(z.string().max(64), "invalid").max(200, "too_many"),
});

export type SubjectIds = z.input<typeof subjectIdsSchema>;
