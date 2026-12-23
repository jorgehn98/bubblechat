import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, OutgoingHttpHeaders, Server, ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  ApiErrorBody,
  ApiErrorCode,
  HistoryMessage,
  HistoryResponse,
  PublicStatus,
  SessionResponse,
} from "../src/api/types.ts";
import { MAX_TURN_CHARS } from "../src/api/types.ts";
import { createAppearances, fitLanguage, pausedMessage, publicConfig, publicStatus } from "./appearances.ts";
import type { Language, MockAppearance } from "./appearances.ts";
import { parseHostQuery, renderHostPage } from "./host-page.ts";
import { contactReply, imageReply, sampleReply, xssReply } from "./replies.ts";

// Development mock of the widget API (docs/widget-api.md), plus host pages on an
// allowed and a denied origin for the browser walkthrough. Everything lives in
// memory and is lost on restart. Run with `node widget/dev/server.ts`.

function portFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    process.stderr.write(`${name} must be a TCP port, got "${raw}"\n`);
    process.exit(1);
  }
  return value;
}

const API_PORT = portFromEnv("WIDGET_DEV_API_PORT", 5181);
const HOST_PORT = portFromEnv("WIDGET_DEV_HOST_PORT", 5180);
const DENIED_PORT = portFromEnv("WIDGET_DEV_DENIED_PORT", 5182);

const API_URL = `http://127.0.0.1:${API_PORT}`;
const HOST_URL = `http://localhost:${HOST_PORT}`;
const DENIED_URL = `http://localhost:${DENIED_PORT}`;

const BUNDLE = new URL("../../public/widget.js", import.meta.url);
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const RETRY_AFTER_SECONDS = 30;
const CHUNK_WORDS = 3;
/** Opens the epilogue of a reply (docs/widget-api.md, `turn`). */
const EPILOGUE_SEPARATOR = "\u001e";

const appearances = createAppearances(HOST_URL);
const knownOrigins = new Set([...appearances.values()].flatMap((appearance) => appearance.origins));

type Session = {
  appearance: MockAppearance;
  language: Language;
  createdAt: number;
  expiresAt: number;
  messages: HistoryMessage[];
  /** As a real lead, the contact is created once per conversation; later `/contact` turns only update it. */
  contactCreated?: boolean;
};

const sessions = new Map<string, Session>();

// ---------------------------------------------------------------- responses

function sendJson(res: ServerResponse, status: number, body: unknown, headers: OutgoingHttpHeaders): void {
  res.writeHead(status, {
    ...headers,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function sendError(
  res: ServerResponse,
  status: number,
  code: ApiErrorCode,
  headers: OutgoingHttpHeaders,
  extra: { message?: string; status?: PublicStatus } = {},
): void {
  const body: ApiErrorBody = { error: extra.message ? { code, message: extra.message } : { code } };
  if (extra.status) body.status = extra.status;
  sendJson(res, status, body, headers);
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end(text);
}

function corsHeaders(origin: string): OutgoingHttpHeaders {
  return {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    // Without this a cross-origin fetch cannot read Retry-After on 429 or the message reference of a turn.
    "Access-Control-Expose-Headers": "Retry-After, X-BubbleChat-Message-Ref",
  };
}

// ---------------------------------------------------------------- requests

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parsed JSON body, or undefined when it is too large or not JSON. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function authenticate(req: IncomingMessage): { token: string; session: Session } | undefined {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "");
  const token = match?.[1];
  if (!token) return undefined;
  const session = sessions.get(token);
  if (!session) return undefined;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return undefined;
  }
  return { token, session };
}

// ---------------------------------------------------------------- streaming

/** Small chunks of a few words each, split on whitespace so no code point is cut. */
function toChunks(text: string): string[] {
  const words = text.match(/\S+\s*|\s+/g) ?? [];
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += CHUNK_WORDS) {
    chunks.push(words.slice(index, index + CHUNK_WORDS).join(""));
  }
  return chunks;
}

/**
 * Streams `text`, then the epilogue if there is one, split in two writes so the widget gets it in pieces;
 * returns true only when the whole reply reached the client.
 */
async function streamText(
  req: IncomingMessage,
  res: ServerResponse,
  headers: OutgoingHttpHeaders,
  text: string,
  cutHalfway: boolean,
  messageRef: string,
  epilogue?: Record<string, string>,
): Promise<boolean> {
  res.writeHead(200, {
    ...headers,
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
    "X-BubbleChat-Message-Ref": messageRef,
  });
  const chunks = toChunks(text);
  const stopAt = cutHalfway ? Math.ceil(chunks.length / 2) : chunks.length;
  for (const chunk of chunks.slice(0, stopAt)) {
    if (res.destroyed) return false;
    res.write(chunk);
    await sleep(30 + Math.random() * 30);
  }
  if (cutHalfway) {
    // Simulates the model failing mid-answer: the chunked body never terminates.
    req.socket.destroy();
    return false;
  }
  if (epilogue) {
    const tail = `${EPILOGUE_SEPARATOR}${JSON.stringify(epilogue)}`;
    const half = Math.ceil(tail.length / 2);
    for (const piece of [tail.slice(0, half), tail.slice(half)]) {
      if (res.destroyed) return false;
      res.write(piece);
      await sleep(30);
    }
  }
  if (res.destroyed) return false;
  res.end();
  return true;
}

// ---------------------------------------------------------------- API routes

async function handleConfig(url: URL, origin: string, res: ServerResponse): Promise<void> {
  const headers = corsHeaders(origin);
  const appearanceId = url.searchParams.get("a");
  if (!appearanceId) return sendError(res, 400, "invalid", headers, { message: "Missing a." });
  const appearance = appearances.get(appearanceId);
  if (!appearance?.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);
  const language = fitLanguage(url.searchParams.get("lang"), appearance.languages);
  sendJson(res, 200, publicConfig(appearance, language), headers);
}

async function handleSession(req: IncomingMessage, origin: string, res: ServerResponse): Promise<void> {
  const headers = corsHeaders(origin);
  const body = await readJson(req);
  if (!isRecord(body) || typeof body.appearanceId !== "string" || typeof body.language !== "string") {
    return sendError(res, 400, "invalid", headers, { message: "Expected { appearanceId, language }." });
  }
  const appearance = appearances.get(body.appearanceId);
  if (!appearance?.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);
  const language = fitLanguage(body.language, appearance.languages);
  const status = publicStatus(appearance, language);
  if (status.state !== "active") {
    const response: SessionResponse = { token: null, expiresAt: null, status };
    return sendJson(res, 200, response, headers);
  }
  const token = randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + SESSION_TTL_MS;
  sessions.set(token, { appearance, language, createdAt, expiresAt, messages: [] });
  const response: SessionResponse = { token, expiresAt: new Date(expiresAt).toISOString(), status };
  sendJson(res, 200, response, headers);
}

async function handlePersistence(req: IncomingMessage, origin: string, res: ServerResponse): Promise<void> {
  const headers = corsHeaders(origin);
  const auth = authenticate(req);
  if (!auth) return sendError(res, 401, "unauthorized", headers);
  const { session } = auth;
  if (!session.appearance.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);
  const body = await readJson(req);
  if (!isRecord(body) || typeof body.remember !== "boolean") {
    return sendError(res, 400, "invalid", headers, { message: "Expected { remember: boolean }." });
  }
  const persistence = session.appearance.conversationPersistence;
  if (!persistence) return sendError(res, 403, "forbidden", headers);
  const ttlMs = body.remember ? persistence.days * 24 * 60 * 60 * 1000 : SESSION_TTL_MS;
  session.expiresAt = session.createdAt + ttlMs;
  sendJson(res, 200, { expiresAt: new Date(session.expiresAt).toISOString() }, headers);
}

function handleHistory(req: IncomingMessage, url: URL, origin: string, res: ServerResponse): void {
  const headers = corsHeaders(origin);
  const auth = authenticate(req);
  if (!auth) return sendError(res, 401, "unauthorized", headers);
  const { appearance, language, messages } = auth.session;
  if (!appearance.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);
  const asked = url.searchParams.get("lang");
  const status = publicStatus(appearance, asked ? fitLanguage(asked, appearance.languages) : language);
  const response: HistoryResponse = { messages, status };
  sendJson(res, 200, response, headers);
}

async function handleTurn(req: IncomingMessage, origin: string, res: ServerResponse): Promise<void> {
  const headers = corsHeaders(origin);
  const auth = authenticate(req);
  if (!auth) return sendError(res, 401, "unauthorized", headers);
  const { token, session } = auth;
  if (!session.appearance.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);

  const body = await readJson(req);
  if (!isRecord(body) || typeof body.text !== "string" || typeof body.language !== "string") {
    return sendError(res, 400, "invalid", headers, { message: "Expected { text, language }." });
  }
  const text = body.text.trim();
  if (text.length === 0 || text.length > MAX_TURN_CHARS) {
    return sendError(res, 400, "invalid", headers, { message: `Text must be 1 to ${MAX_TURN_CHARS} characters.` });
  }
  const language = fitLanguage(body.language, session.appearance.languages);
  const status = publicStatus(session.appearance, language);
  if (status.state !== "active") return sendError(res, 409, "not_active", headers, { status });

  switch (text) {
    case "/429":
      return sendError(res, 429, "rate_limited", { ...headers, "Retry-After": String(RETRY_AFTER_SECONDS) });
    case "/409":
      return sendError(res, 409, "not_active", headers, {
        status: { state: "paused", message: pausedMessage[language] },
      });
    case "/500":
      return sendError(res, 500, "internal", headers);
    case "/401":
      // Behaves like an expired session: the token stops working for /history too.
      sessions.delete(token);
      return sendError(res, 401, "unauthorized", headers);
  }

  // The visitor's message is stored before streaming, so a failed answer never loses it.
  session.messages.push({ role: "user", text, at: new Date().toISOString(), complete: true });
  // A Map, not an object: a question such as "constructor" must get the sample answer, not an inherited property.
  const replies = new Map([
    ["/xss", xssReply],
    ["/image", imageReply],
    ["/contact", contactReply(language)],
  ]);
  const wantsEpilogue = body.epilogue === true;
  // As the real server: with an epilogue asked for, the separator only ever opens it (an echoed question may hold one).
  const answer = replies.get(text) ?? sampleReply(text, language);
  const reply = wantsEpilogue ? answer.replaceAll(EPILOGUE_SEPARATOR, "") : answer;
  // `/epilogue` carries a key the widget does not know, which it must ignore.
  const epilogue: Record<string, string> | undefined =
    text === "/contact" && !session.contactCreated ? { contact: "created" } : text === "/epilogue" ? { unknown: "ignored" } : undefined;
  const messageRef = randomUUID().replaceAll("-", "");
  const completed = await streamText(req, res, headers, reply, text === "/fail", messageRef, wantsEpilogue ? epilogue : undefined);
  // Only once the widget heard of it: a turn that did not ask leaves the next `/contact` to say it.
  if (completed && wantsEpilogue && text === "/contact") session.contactCreated = true;
  if (completed) session.messages.push({ role: "assistant", text: reply, at: new Date().toISOString(), complete: true, ref: messageRef });
}

async function handleFeedback(req: IncomingMessage, origin: string, res: ServerResponse): Promise<void> {
  const headers = corsHeaders(origin);
  const auth = authenticate(req);
  if (!auth) return sendError(res, 401, "unauthorized", headers);
  if (!auth.session.appearance.origins.includes(origin)) return sendError(res, 403, "origin_denied", headers);
  const body = await readJson(req);
  if (!isRecord(body) || typeof body.ref !== "string" || !(body.value === null || body.value === "positive" || body.value === "negative")) {
    return sendError(res, 400, "invalid", headers, { message: "Expected { ref, value }." });
  }
  const message = auth.session.messages.find((item) => item.role === "assistant" && item.ref === body.ref);
  if (!message) return sendError(res, 404, "not_found", headers);
  if (body.value === null) delete message.feedback;
  else message.feedback = body.value;
  sendJson(res, 200, { value: body.value }, headers);
}

async function serveBundle(res: ServerResponse): Promise<void> {
  let source: Buffer;
  try {
    source = await readFile(BUNDLE);
  } catch {
    return sendText(res, 404, "public/widget.js not found: run `pnpm build:widget` first.\n");
  }
  res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
  res.end(source);
}

async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", API_URL);
  if (url.pathname === "/widget.js" && req.method === "GET") return serveBundle(res);
  if (!url.pathname.startsWith("/api/widget/")) return sendText(res, 404, "Not found\n");

  const origin = req.headers.origin;
  if (!origin || !knownOrigins.has(origin)) return sendError(res, 403, "origin_denied", { Vary: "Origin" });

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...corsHeaders(origin),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
    });
    res.end();
    return;
  }

  switch (`${req.method} ${url.pathname}`) {
    case "GET /api/widget/config":
      return handleConfig(url, origin, res);
    case "POST /api/widget/session":
      return handleSession(req, origin, res);
    case "POST /api/widget/persistence":
      return handlePersistence(req, origin, res);
    case "GET /api/widget/history":
      return handleHistory(req, url, origin, res);
    case "POST /api/widget/turn":
      return handleTurn(req, origin, res);
    case "POST /api/widget/feedback":
      return handleFeedback(req, origin, res);
    default:
      return sendError(res, 404, "not_found", corsHeaders(origin));
  }
}

// ---------------------------------------------------------------- servers

function log(name: string, req: IncomingMessage, res: ServerResponse): void {
  res.on("close", () => {
    const outcome = res.writableFinished ? String(res.statusCode) : `${res.statusCode} (cut)`;
    process.stdout.write(`[${name}] ${req.method} ${req.url} ${outcome}\n`);
  });
}

const apiServer = createServer((req, res) => {
  log("api", req, res);
  handleApi(req, res).catch((error: unknown) => {
    process.stderr.write(`[api] ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    if (res.headersSent) res.destroy();
    else sendError(res, 500, "internal", {});
  });
});

function hostServer(name: string, allowed: boolean): Server {
  return createServer((req, res) => {
    log(name, req, res);
    const url = new URL(req.url ?? "/", allowed ? HOST_URL : DENIED_URL);
    if (url.pathname !== "/" || req.method !== "GET") return sendText(res, 404, "Not found\n");
    const html = renderHostPage(parseHostQuery(url.searchParams), {
      allowed,
      scriptUrl: `${API_URL}/widget.js`,
      allowedUrl: HOST_URL,
      deniedUrl: DENIED_URL,
      appearances,
    });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
}

const listeners: { server: Server; host: string; port: number; label: string }[] = [
  { server: apiServer, host: "127.0.0.1", port: API_PORT, label: `API and bundle  ${API_URL}` },
  { server: hostServer("host", true), host: "localhost", port: HOST_PORT, label: `Allowed host    ${HOST_URL}` },
  { server: hostServer("denied", false), host: "localhost", port: DENIED_PORT, label: `Denied host     ${DENIED_URL}` },
];

for (const { server, host, port, label } of listeners) {
  server.on("error", (error) => {
    process.stderr.write(`Cannot listen on ${host}:${port}: ${error.message}\n`);
    process.exit(1);
  });
  server.listen(port, host, () => process.stdout.write(`${label}\n`));
}

function shutdown(signal: string): void {
  process.stdout.write(`${signal}: closing\n`);
  for (const { server } of listeners) {
    server.close();
    // Open streams and keep-alive sockets would otherwise hold the process.
    server.closeAllConnections();
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);