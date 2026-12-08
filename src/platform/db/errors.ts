const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

function codeOf(value: unknown): string | undefined {
  return value && typeof value === "object" && "code" in value && typeof value.code === "string" && CODE.test(value.code)
    ? value.code
    : undefined;
}

/**
 * A loggable code for an error: the SQLSTATE or Node error code, never the
 * message. Drizzle puts query parameters in its messages, and those can be
 * personal data or secrets.
 */
export function safeErrorCode(error: unknown): string {
  const cause = error && typeof error === "object" && "cause" in error ? error.cause : undefined;
  return codeOf(cause) ?? codeOf(error) ?? (error instanceof Error ? error.name : "unknown");
}
