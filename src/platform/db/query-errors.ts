import { PgPreparedQuery } from "drizzle-orm/pg-core";
import { drizzle, PostgresJsSession, PostgresJsTransaction } from "drizzle-orm/postgres-js";
import type postgres from "postgres";

// A failed query reaches loggers nothing here controls (Next's, Better Auth's), which print the whole
// error. Drizzle puts the parameters in its message and stack and keeps them as properties, and
// Postgres repeats values in `detail` and in some messages: session tokens and personal data. So the
// error is rebuilt where it is born, from what is known to hold no value.

/**
 * SQLSTATE classes whose primary message names objects and server state only. Others quote the
 * value (22: `invalid input syntax for type uuid: "…"`) or carry free text (P0, a raised message).
 */
const MESSAGE_WITHOUT_VALUES = /^(08|23|25|28|3D|40|42|53|54|55|57|58)/;

const CAUSE_FIELDS = ["code", "errno", "syscall", "address", "port", "severity", "schema_name", "table_name", "column_name", "constraint_name", "routine"] as const;

/** Keeps the frames of `from` under the new header. Without them, rather than with its message. */
function withFramesOf(error: Error, from: unknown): void {
  const stack = from instanceof Error ? from.stack : undefined;
  const message = from instanceof Error ? from.message : "";
  const at = message ? (stack?.indexOf(message) ?? -1) : -1;
  error.stack = `${error.name}: ${error.message}${at < 0 ? "" : stack!.slice(at + message.length)}`;
}

function safeCause(cause: unknown): Error | undefined {
  if (!(cause instanceof Error)) return undefined;
  const source = cause as Error & Partial<Record<(typeof CAUSE_FIELDS)[number], unknown>>;
  const code = typeof source.code === "string" ? source.code : undefined;
  let message = cause.name;
  // From the server: it has a severity. From the socket: it has an errno or a syscall.
  if (source.severity !== undefined) message = code && MESSAGE_WITHOUT_VALUES.test(code) ? cause.message : `Postgres error ${code ?? "unknown"}`;
  else if (source.errno !== undefined || source.syscall !== undefined) message = cause.message;
  const safe = new Error(message);
  // The production build minifies class names, so the driver's own `name` can read "e": a server error is named by its severity.
  Object.defineProperty(safe, "name", { value: source.severity === undefined ? cause.name : "PostgresError", writable: true, configurable: true });
  for (const field of CAUSE_FIELDS) if (source[field] !== undefined) Object.assign(safe, { [field]: source[field] });
  withFramesOf(safe, cause);
  return safe;
}

/** The statement with its placeholders ($1…), never the parameters, over a cause without values. */
function safeQueryError(query: string, error: unknown): Error {
  const cause = error && typeof error === "object" && "cause" in error ? error.cause : error;
  const safe = new Error(`Failed query: ${query}`, { cause: safeCause(cause) });
  withFramesOf(safe, error);
  return safe;
}

type RunQuery = (this: unknown, query: string, params: unknown, run: () => Promise<unknown>) => Promise<unknown>;
const SAFE = Symbol.for("bubblechat.db.safeQueryErrors");

/**
 * Every Drizzle query on Postgres, in or out of a transaction, ends in `queryWithCache`, which is
 * where the error with the parameters is thrown. It is internal to Drizzle and has no public hook.
 * Opening the database fails if the method is gone, but not if an upgrade keeps it and stops using
 * it: the version is pinned and query-errors.int.test.ts is what catches that.
 */
function sanitizeQueryErrors(): void {
  const prototype = PgPreparedQuery.prototype as unknown as { queryWithCache?: RunQuery; [SAFE]?: true };
  if (prototype[SAFE]) return;
  const original = prototype.queryWithCache;
  if (typeof original !== "function") throw new Error("drizzle_query_runner_missing");
  prototype.queryWithCache = async function (query, params, run) {
    try {
      return await original.call(this, query, params, run);
    } catch (error) {
      // The original is not kept as the cause on purpose: it is what holds the values.
      // oxlint-disable-next-line eslint/preserve-caught-error
      throw safeQueryError(query, error);
    }
  };
  prototype[SAFE] = true;
}

/**
 * An error of the driver itself, not of the callback: a server error has a severity, a lost connection a
 * string errno (the driver sets it to the code; Node's own system errors carry a number), and one that
 * failed a query (QUERY_TIMEOUT, a cancelled statement) carries that query's `parameters`, hidden.
 * Recognised by these and not by class, which the build renames.
 */
function isDriverError(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  return "severity" in error || "parameters" in error || ("code" in error && "errno" in error && typeof error.errno === "string");
}

type RunTransaction = (this: unknown, ...args: unknown[]) => Promise<unknown>;

/**
 * A transaction (or a savepoint) can throw the driver's own error, which never went through Drizzle:
 * postgres.js rethrows it when the callback swallowed the failed query, and a failed commit or a lost
 * connection is one too. Whatever its kind, it can carry the parameters of the query it failed.
 * Anything else the callback throws goes through as it is.
 */
function sanitizeTransactionErrors(): void {
  for (const { prototype } of [PostgresJsSession, PostgresJsTransaction]) {
    const target = prototype as unknown as { transaction: RunTransaction; [SAFE]?: true };
    if (Object.hasOwn(target, SAFE)) continue;
    const original = target.transaction;
    target.transaction = async function (...args) {
      try {
        return await original.apply(this, args);
      } catch (error) {
        if (!isDriverError(error)) throw error;
        const safe = new Error("Failed transaction", { cause: safeCause(error) });
        withFramesOf(safe, error);
        throw safe;
      }
    };
    target[SAFE] = true;
  }
}

/** The only way to open Drizzle here: the errors of its queries and transactions never carry the values. */
export function openDrizzle<Client extends postgres.Sql>(client: Client) {
  sanitizeQueryErrors();
  sanitizeTransactionErrors();
  return drizzle({ client });
}
