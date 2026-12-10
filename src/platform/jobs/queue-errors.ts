import { safeErrorCode } from "@/platform/db/errors";

// With the database down every worker fails every couple of seconds: one line per code and interval.
const REPEAT_AFTER_MS = 60_000;

// node-postgres reports these with no code, only a fixed message; the first match wins.
const UNCODED: ReadonlyArray<readonly [RegExp, string]> = [
  [/timeout exceeded when trying to connect|due to connection timeout|^timeout expired/, "CONNECT_TIMEOUT"],
  [/Connection terminated|not queryable/, "CONNECTION_TERMINATED"],
  [/Query read timeout/, "QUERY_TIMEOUT"],
];

// pg-boss emits errors and also plain copies of them (`{ ...error, message, queue }`), which have no name.
function queueErrorCode(error: unknown): string {
  const code = safeErrorCode(error);
  if (code !== "unknown" && code !== "Error") return code;
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  return UNCODED.find(([pattern]) => pattern.test(message))?.[1] ?? code;
}

/** Logs the code of a job queue's errors: the first one at once, then a count at most once a minute. */
export function queueErrorLog(): (error: unknown) => void {
  const written = new Map<string, { at: number; held: number }>();
  return (error) => {
    const code = queueErrorCode(error);
    const last = written.get(code);
    if (last && Date.now() - last.at < REPEAT_AFTER_MS) {
      last.held += 1;
      return;
    }
    console.error(`Job queue error: ${code}${last?.held ? ` (${last.held} more since the last line)` : ""}`);
    written.set(code, { at: Date.now(), held: 0 });
  };
}
