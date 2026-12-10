// A health check must answer even when the database does not: a frozen server (or a lost network) leaves
// a query pending with no error. Under the 5 s the compose healthcheck waits.
const HEALTH_DEADLINE_MS = 3_000;

/**
 * The work, or an error with code `DEADLINE_EXCEEDED` once the health deadline passes. The work is not
 * cancelled (the driver has no way to for a query already sent): it settles later, unobserved.
 */
export async function withinHealthDeadline<T>(work: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("deadline exceeded"), { code: "DEADLINE_EXCEEDED" })), HEALTH_DEADLINE_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
