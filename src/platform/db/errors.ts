const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

function codeOf(value: unknown): string | undefined {
  return value && typeof value === "object" && "code" in value && typeof value.code === "string" && CODE.test(value.code)
    ? value.code
    : undefined;
}

/**
 * A loggable code for an error: the SQLSTATE or Node error code, never the
 * message, which can hold personal data or secrets (query errors are rebuilt
 * without values in query-errors.ts; errors of other origins are not).
 */
export function safeErrorCode(error: unknown): string {
  const cause = error && typeof error === "object" && "cause" in error ? error.cause : undefined;
  return codeOf(cause) ?? codeOf(error) ?? (error instanceof Error ? error.name : "unknown");
}

/** The Postgres error behind a failed query, if any: Drizzle wraps the driver's error as `cause`. */
function postgresError(error: unknown): { code?: unknown; constraint_name?: unknown } | undefined {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 3; depth++) {
    if ("code" in current && typeof current.code === "string" && /^[0-9A-Z]{5}$/.test(current.code)) return current;
    current = "cause" in current ? current.cause : undefined;
  }
  return undefined;
}

/** True for a unique violation (SQLSTATE 23505), optionally of one named constraint or index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const pg = postgresError(error);
  return pg?.code === "23505" && (constraint === undefined || pg.constraint_name === constraint);
}

/** True for a foreign key violation (SQLSTATE 23503). */
export function isForeignKeyViolation(error: unknown): boolean {
  return postgresError(error)?.code === "23503";
}
