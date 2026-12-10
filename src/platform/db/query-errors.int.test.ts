import { inspect } from "node:util";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "./client";
import { isUniqueViolation, safeErrorCode } from "./errors";

// Values that must not appear anywhere a logger can look: a session token and personal data.
const TOKEN = "canary-session-token-9f2c";
const EMAIL = "canary.person@example.test";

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
