// The server's own bundles (instrumentation, route handlers) each get their copy of this module, so the
// controller lives on globalThis, as the client IP flag does.
const DRAIN = Symbol.for("bubblechat.drain");
const holder = globalThis as typeof globalThis & { [DRAIN]?: AbortController };

function controller(): AbortController {
  return (holder[DRAIN] ??= new AbortController());
}

/**
 * Aborts when a stop has waited as long as it will for the requests in progress. Work that can last as long as
 * the model takes (an agent turn) combines it with its request's signal, so it ends by itself, storing what it
 * has, while its connection is still open: closing the connection first would let Next.js exit before it saves.
 */
export function drainSignal(): AbortSignal {
  return controller().signal;
}

/** Fires drainSignal. Called once, at the end of the drain time of a stop. */
export function endDrain(): void {
  controller().abort(new Error("shutdown_drain_ended"));
}
