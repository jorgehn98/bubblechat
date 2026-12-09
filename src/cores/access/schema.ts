import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Better Auth reads and writes these tables through its Drizzle adapter, which
// looks columns up by Better Auth's field names: keep the property names
// (emailVerified, userId, ...) as they are; the SQL column names are free.

export const accUser = pgTable(
  "acc_user",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    email: text("email").notNull().unique("acc_user_email_key"),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Owned by access, not by Better Auth: it never creates or edits users here
    // (sign-up is off and only sign-in and sign-out are routed to it).
    role: text("role", { enum: ["admin", "user"] }).notNull().default("user"),
    // References cli_clients(id): the foreign key is declared in the migration,
    // because this core may not import the clients schema.
    clientId: uuid("client_id"),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    // Wrong current passwords in a row in changeOwnPassword.
    passwordFailures: integer("password_failures").notNull().default(0),
  },
  (table) => [
    check("acc_user_role_check", sql`${table.role} in ('admin', 'user')`),
    // The admin has no client and every other user has exactly one.
    check("acc_user_client_check", sql`(${table.role} = 'admin') = (${table.clientId} is null)`),
    // Better Auth looks emails up in lowercase.
    check("acc_user_email_lower_check", sql`${table.email} = lower(${table.email})`),
    // Exactly one admin per instance.
    uniqueIndex("acc_user_single_admin").on(table.role).where(sql`${table.role} = 'admin'`),
    index("acc_user_client_created_idx").on(table.clientId, table.createdAt, table.id),
  ],
);

export const accSession = pgTable(
  "acc_session",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique("acc_session_token_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => accUser.id, { onDelete: "cascade" }),
  },
  (table) => [index("acc_session_user_idx").on(table.userId)],
);

export const accAccount = pgTable(
  "acc_account",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => accUser.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("acc_account_user_idx").on(table.userId),
    uniqueIndex("acc_account_provider_key").on(table.providerId, table.accountId),
  ],
);

// Unused without email flows, but part of Better Auth's core schema.
export const accVerification = pgTable(
  "acc_verification",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("acc_verification_identifier_idx").on(table.identifier)],
);

// Sign-in attempt counters, shared by every process through the database.
export const accRateLimit = pgTable("acc_rate_limit", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull().unique("acc_rate_limit_key_key"),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// Read-only credentials of the MCP surface (ACC-D14). Only the hash of a token is stored.
export const accMcpTokens = pgTable(
  "acc_mcp_tokens",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    // Hex SHA-256 of the token.
    tokenHash: text("token_hash").notNull().unique("acc_mcp_tokens_token_hash_key"),
    // The first 8 characters of the token, to recognise it in the panel.
    prefix: text("prefix").notNull(),
    personalData: boolean("personal_data").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => accUser.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    check("acc_mcp_tokens_name_check", sql`char_length(${table.name}) between 1 and 60`),
    // The active ones, for the cap. Expiry depends on the clock, so it cannot be part of the predicate.
    index("acc_mcp_tokens_active_idx").on(table.expiresAt).where(sql`${table.revokedAt} is null`),
  ],
);
