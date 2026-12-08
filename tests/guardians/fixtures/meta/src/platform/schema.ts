// @ts-nocheck
import { pgTable, text } from "drizzle-orm/pg-core";

export const ok = pgTable("plt_ok", { id: text() });
export const nobody = pgTable("zzz_nobody", { id: text() });
