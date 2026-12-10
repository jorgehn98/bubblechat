import { pgTable, text } from "drizzle-orm/pg-core";

// Violation (#1): re-exporting a builder lets other files declare tables unseen.
export { pgTable as makeTable } from "drizzle-orm/pg-core";

// Violation (#2): a table declared outside a schema.ts.
export const temp = pgTable("bet_temp", { id: text() });
// Violation (#3): the builder escapes through an object.
export const builders = { pgTable };
// Violation (#4): the module loaded at runtime.
export const load = () => import("drizzle-orm/pg-core");
