import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { getTableName } from "drizzle-orm";

/** The existing row's column inside `on conflict do update`, where an unqualified name would be ambiguous. */
export const current = (table: PgTable, column: AnyPgColumn): SQL => sql`${sql.identifier(getTableName(table))}.${sql.identifier(column.name)}`;

/** The row that was proposed for insertion. */
export const proposed = (column: AnyPgColumn): SQL => sql`excluded.${sql.identifier(column.name)}`;
