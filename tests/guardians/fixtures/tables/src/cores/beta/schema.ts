import * as pg from "drizzle-orm/pg-core";

// Violation: importing another owner's schema.
import { items } from "../alpha/schema";

export const orders = pg.pgTable("bet_orders", { id: pg.text(), item: pg.text().references(() => items.id) });
export const kind = pg.pgEnum("bet_kind", ["a", "b"]);

// Violation: the name cannot be checked.
const name = "bet_dynamic";
export const dynamic = pg.pgTable(name, { id: pg.text() });
