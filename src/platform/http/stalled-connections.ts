import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

/** A request the server has read the headers of and has not answered yet. */
export interface PendingRequest<S> {
  socket: S;
  /** True once the whole body has arrived. */
  complete: boolean;
}

/**
 * The sockets to cut so a shutdown does not wait for them: every one except those holding a request
 * that has arrived whole and is still being answered. That leaves out idle keep-alive connections,
 * headers or a body that never finish arriving and a connection that sent nothing, none of which
 * will ever be answered. Node stops checking the header and request timeouts once `server.close()`
 * is called, so without this such a connection holds the stop until the orchestrator kills the process.
 */
export function stalledSockets<S>(sockets: Iterable<S>, pending: Iterable<PendingRequest<S>>): S[] {
  const answering = new Set<S>();
  for (const request of pending) if (request.complete) answering.add(request.socket);
  return [...sockets].filter((socket) => !answering.has(socket));
}

const sockets = new Set<Socket>();
const pending = new Set<IncomingMessage>();
let tracking = false;

/** Starts keeping the open sockets and requests of every HTTP server in this process. Idempotent. */
export function trackConnections(): void {
  if (tracking) return;
  tracking = true;
  subscribe("net.server.socket", (message) => {
    const { socket } = message as { socket: Socket };
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  subscribe("http.server.request.start", (message) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    pending.add(request);
    response.once("close", () => pending.delete(request));
  });
}

/** Destroys the connections that will not be answered (see stalledSockets); the ones answering a request are left alone. */
export function closeStalledConnections(): void {
  const requests = [...pending].map((request) => ({ socket: request.socket, complete: request.complete }));
  for (const socket of stalledSockets(sockets, requests)) socket.destroy();
}
