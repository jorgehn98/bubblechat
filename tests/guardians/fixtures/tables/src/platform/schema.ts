// @ts-nocheck
import { pgTable, text } from "drizzle-orm/pg-core";

export const events = pgTable("plt_events", { id: text() });
