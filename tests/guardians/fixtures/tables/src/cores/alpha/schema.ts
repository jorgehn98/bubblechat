// @ts-nocheck
import { pgTable as table, text } from "drizzle-orm/pg-core";

export const items = table("alp_items", { id: text() });
// Violations: another owner's prefix, and a name that beta declares too.
export const orders = table("bet_orders", { id: text() });
