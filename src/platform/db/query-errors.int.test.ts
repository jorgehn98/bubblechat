import { inspect } from "node:util";

import { eq, sql } from "drizzle-orm";
import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import postgres, { PostgresError } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "./client";
import { isUniqueViolation, safeErrorCode } from "./errors";
import { openDrizzle } from "./query-errors";

// Values that must not appear anywhere a logger can look: a session token and personal data.
const TOKEN = "canary-session-token-9f2c";
const EMAIL = "canary.person@example.test";

/** The temporary table, for the query builder: the path Better Auth's adapter takes. */
const canary = pgTable("canary", { email: text("email"), id: uuid("id") });

let db: Db;
beforeAll(async () => {
  db = createDb(process.env.DATABASE_URL!, { max: 1 });
  await db.execute(sql`create temporary table canary (email text unique, age integer check (age > 0), id uuid)`);
});
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
});

async function failureOf(query: () => PromiseLike<unknown>): Promise<Error> {
  try {
    await query();
  } catch (error) {
    return error as Error;
  }
  throw new Error("the query did not fail");
}

/** Everything a logger can read from an error: its text, what console.error prints and its JSON. */
function everything(error: Error): string {
  const cause = error.cause as Error | undefined;
  return [error.message, error.stack, inspect(error, { depth: 10, showHidden: true }), JSON.stringify(error), cause?.message, cause?.stack, JSON.stringify(cause)].join("\n");
}

type Swallowing = (tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) => Promise<void>;

const insert = (email: string, age = 1) => db.execute(sql`insert into canary (email, age) values (${email}, ${age})`);

describe("the error of a failed query", () => {
  it("keeps the statement, the SQLSTATE and the constraint, not the parameters or Postgres's detail", async () => {
    await insert(EMAIL);
    const error = await failureOf(() => insert(EMAIL));
    expect(everything(error)).not.toContain(EMAIL);
    expect(error.message).toBe("Failed query: insert into canary (email, age) values ($1, $2)");
    expect(error.stack).toContain("\n    at ");
    expect(error.cause).toMatchObject({ name: "PostgresError", code: "23505", constraint_name: "canary_email_key", message: expect.stringContaining("duplicate key") });
    expect(safeErrorCode(error)).toBe("23505");
    expect(isUniqueViolation(error, "canary_email_key")).toBe(true);
  });

  // Drizzle runs built queries through another branch than `execute`; if an upgrade stops going
  // through the hooked method on either, this is what notices.
  it("does the same for a built select and a built insert", async () => {
    const select = await failureOf(() => db.select().from(canary).where(eq(canary.id, TOKEN)));
    expect(everything(select)).not.toContain(TOKEN);
    expect(select.message).toBe('Failed query: select "email", "id" from "canary" where "canary"."id" = $1');
    expect(safeErrorCode(select)).toBe("22P02");

    const email = `built.${EMAIL}`;
    await db.insert(canary).values({ email });
    const repeated = await failureOf(() => db.insert(canary).values({ email }).returning());
    expect(everything(repeated)).not.toContain(EMAIL);
    expect(safeErrorCode(repeated)).toBe("23505");
  });

  it("drops the whole row Postgres quotes when a check fails", async () => {
    const error = await failureOf(() => insert(EMAIL.replace("canary", "other"), -1));
    expect(everything(error)).not.toContain("person@example.test");
    expect(safeErrorCode(error)).toBe("23514");
  });

  it("drops a message that quotes the value", async () => {
    const error = await failureOf(() => db.execute(sql`select 1 from canary where id = ${TOKEN}`));
    expect(everything(error)).not.toContain(TOKEN);
    expect((error.cause as Error).message).toBe("Postgres error 22P02");
  });

  it("does the same inside a transaction", async () => {
    const error = await failureOf(() => db.transaction((tx) => tx.execute(sql`select ${TOKEN} from missing_table`)));
    expect(everything(error)).not.toContain(TOKEN);
    expect(error.cause).toMatchObject({ code: "42P01", message: 'relation "missing_table" does not exist' });
  });

  // postgres.js rethrows the driver's own error, `detail` included, when a transaction's callback
  // swallows a failed query: it never goes through Drizzle's.
  it.each([
    ["transaction", (swallowing: Swallowing) => db.transaction(swallowing)],
    ["savepoint", (swallowing: Swallowing) => db.transaction((tx) => tx.transaction(swallowing))],
  ])("sanitizes what a %s throws when its callback swallowed the failed query", async (_, open) => {
    const email = `swallowed.${EMAIL}`;
    await db.execute(sql`insert into canary (email) values (${email}) on conflict do nothing`);
    const error = await failureOf(() =>
      open(async (tx) => {
        await tx.execute(sql`insert into canary (email) values (${email})`).catch(() => {});
      }),
    );
    expect(everything(error)).not.toContain(EMAIL);
    expect(error.message).toBe("Failed transaction");
    expect(error.cause).toMatchObject({ name: "PostgresError", code: "23505", constraint_name: "canary_email_key" });
    expect(isUniqueViolation(error, "canary_email_key")).toBe(true);
  });

  // next build minifies the driver's class, and the driver names its errors after it (this.constructor.name).
  it("still sanitizes it when the build renamed the driver's error class", async () => {
    const original = Object.getOwnPropertyDescriptor(PostgresError, "name")!;
    Object.defineProperty(PostgresError, "name", { value: "e", configurable: true });
    try {
      const email = `minified.${EMAIL}`;
      await db.execute(sql`insert into canary (email) values (${email}) on conflict do nothing`);
      const error = await failureOf(() =>
        db.transaction(async (tx) => {
          await tx.execute(sql`insert into canary (email) values (${email})`).catch(() => {});
        }),
      );
      expect(everything(error)).not.toContain(EMAIL);
      expect(error.message).toBe("Failed transaction");
      expect(error.cause).toMatchObject({ name: "PostgresError", code: "23505" });
    } finally {
      Object.defineProperty(PostgresError, "name", original);
    }
  });

  // The driver's errors that are not the server's (QUERY_TIMEOUT, a cancelled statement, a lost connection)
  // carry the failed query's parameters as hidden properties, and the transaction rethrows them as they are.
  it("sanitizes a client-side failure the transaction rethrows, keeping its code", async () => {
    const client = postgres(process.env.DATABASE_URL!, { max: 1, query_timeout: 1 });
    const timed = openDrizzle(client);
    try {
      const error = await failureOf(() =>
        timed.transaction(async (tx) => {
          await tx.execute(sql`select pg_sleep(3), ${TOKEN}`).catch(() => {});
        }),
      );
      expect(everything(error)).not.toContain(TOKEN);
      expect(inspect(error, { depth: 10, showHidden: true })).not.toContain(TOKEN);
      expect(error.message).toBe("Failed transaction");
      expect(safeErrorCode(error)).toBe("QUERY_TIMEOUT");
    } finally {
      await client.end({ timeout: 1 });
    }
  });

  it("keeps the code of a connection lost inside a transaction", async () => {
    const own = createDb(process.env.DATABASE_URL!, { max: 1 });
    try {
      const error = await failureOf(() =>
        own.transaction(async (tx) => {
          await tx.execute(sql`select 1`);
          void own.$client.end({ timeout: 0 });
          await new Promise((resolve) => setTimeout(resolve, 100));
          await tx.execute(sql`select ${TOKEN}`).catch(() => {});
        }),
      );
      expect(everything(error)).not.toContain(TOKEN);
      expect(error.message).toBe("Failed transaction");
      expect(error.cause).toMatchObject({ code: "CONNECTION_CLOSED", errno: "CONNECTION_CLOSED", port: expect.any(Number) });
    } finally {
      await own.$client.end({ timeout: 1 });
    }
  });

  it("lets what the callback throws itself through unchanged", async () => {
    const refused = new RangeError("the command refused");
    const error = await failureOf(() =>
      db.transaction(async () => {
        throw refused;
      }),
    );
    expect(error).toBe(refused);
  });

  it("keeps the network code when the database cannot be reached", async () => {
    const unreachable = createDb("postgres://nobody:nothing@127.0.0.1:1/none", { max: 1 });
    try {
      const error = await failureOf(() => unreachable.execute(sql`select ${TOKEN}`));
      expect(everything(error)).not.toContain(TOKEN);
      expect(safeErrorCode(error)).toBe("ECONNREFUSED");
      expect((error.cause as Error).message).toContain("ECONNREFUSED");
    } finally {
      await unreachable.$client.end({ timeout: 1 });
    }
  });
});
