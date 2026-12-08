import { pgEnum, pgSchema, pgSequence, pgTableCreator, pgView, pgTable as table, text } from "drizzle-orm/pg-core";

export const items = table("alp_items", { id: text() });
export const status = pgEnum("alp_status", ["on", "off"]);
// Violations: another owner's prefix, and a name that beta declares too.
export const orders = table("bet_orders", { id: text() });
// Violation: a sequence with another owner's prefix (sequences, enums and views share the namespace).
export const sequence = pgSequence("bet_seq");
// Violation: a view named like a table.
export const itemsView = pgView("alp_items", { id: text() }).existing();
// Violations: computed names and objects in another Postgres schema cannot be attributed.
export const prefixed = pgTableCreator((name) => `alp_${name}`);
export const other = pgSchema("other");
