import { pgTable, text } from "drizzle-orm/pg-core";

export const items = pgTable("alp_items", { id: text() });
export type Item = typeof items.$inferSelect;
