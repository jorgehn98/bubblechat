import { beginIngest, ingestDocument, IngestUnauthorizedError, type IngestSession } from "@/cores/ingest";
import { AddDocumentError, KNOWLEDGE_LIMITS } from "@/cores/knowledge";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, isUuid, NotFoundError } from "@/platform/domain";

import { json, methodNotAllowed } from "../../_lib/http";
import {
  BODY_DEADLINE_MS,
  declaredContentLength,
  InvalidMultipart,
  readBoundedBody,
  readMultipart,
  readTurns,
  UploadTimeout,
  UploadTooLarge,
  userUploads,
} from "../../_lib/upload";
import { bearerToken } from "../../widget/_lib/request";

// The operator's automations add or replace knowledge documents here (docs/guides/ingest-api.md). The key in
// `Authorization: Bearer` names the client; no cookie, no Origin, no CORS. Nothing of the key or body is logged.

const ENVELOPE_BYTES = 64 * 1024;
const MAX_MULTIPART_BYTES = KNOWLEDGE_LIMITS.maxUploadBytes + ENVELOPE_BYTES;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

const invalidBody = (fields: Record<string, string>) => json(400, { error: "invalid_body", fields });
const newFields = () => Object.create(null) as Record<string, string>;

type DocumentRequest =
  | { botId: string; name?: string; file: { name: string; bytes: Uint8Array } }
  | { botId: string; name: string; text: string };

type Parsed = { ok: true; value: DocumentRequest } | { ok: false; fields: Record<string, string> };

function parseJson(value: unknown): Parsed {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, fields: { input: "invalid" } };
  const record = value as Record<string, unknown>;
  const fields = newFields();
  for (const key of Object.keys(record)) {
    if (key !== "botId" && key !== "name" && key !== "text") fields[key] = "unknown";
  }
  const { botId, name, text } = record;
  if (botId === undefined) fields.botId = "required";
  else if (typeof botId !== "string" || !isUuid(botId)) fields.botId = "invalid";
  if (name === undefined) fields.name = "required";
  else if (typeof name !== "string") fields.name = "invalid";
  if (text === undefined) fields.text = "required";
  else if (typeof text !== "string") fields.text = "invalid";
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { botId: botId as string, name: name as string, text: text as string } };
}

async function parseMultipart(form: FormData): Promise<Parsed> {
  const fields = newFields();
  const allowed = new Set(["botId", "name", "file"]);
  for (const key of form.keys()) {
    if (!allowed.has(key)) fields[key] = "unknown";
  }
  const botValues = form.getAll("botId");
  if (botValues.length === 0) fields.botId = "required";
  else if (botValues.length > 1 || typeof botValues[0] !== "string" || !isUuid(botValues[0])) fields.botId = "invalid";
  const fileValues = form.getAll("file");
  if (fileValues.length === 0) fields.file = "required";
  else if (fileValues.length > 1 || !(fileValues[0] instanceof File)) fields.file = "invalid";
  const nameValues = form.getAll("name");
  if (nameValues.length > 1 || (nameValues.length === 1 && typeof nameValues[0] !== "string")) fields.name = "invalid";
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  const file = fileValues[0] as File;
  const name = nameValues[0] as string | undefined;
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    ok: true,
    value: {
      botId: botValues[0] as string,
      ...(name === undefined ? {} : { name }),
      file: { name: file.name, bytes },
    },
  };
}

function readFailure(error: unknown): Response | null {
  if (error instanceof UploadTimeout) return json(408, { error: "timeout" });
  if (error instanceof UploadTooLarge) return json(413, { error: "too_large" });
  if (error instanceof InvalidMultipart) return invalidBody({ input: "invalid" });
  return null;
}

function commandFailure(error: unknown): Response | null {
  if (error instanceof IngestUnauthorizedError) return json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
  if (error instanceof AddDocumentError) {
    if (error.code === "too_large") return json(413, { error: "too_large" });
    if (error.code === "too_many_queued") return json(429, { error: "too_many_queued" });
    if (error.code === "extraction_busy") return json(409, { error: "extraction_busy" });
    return json(422, { error: error.code });
  }
  if (error instanceof InvalidInputError) return invalidBody(error.fields);
  if (error instanceof NotFoundError) return json(422, { error: "bot_not_found" });
  return null;
}

async function add(session: IngestSession, parsed: Parsed): Promise<Response> {
  if (!parsed.ok) return invalidBody(parsed.fields);
  try {
    const added = await ingestDocument(session, parsed.value);
    return json(202, { id: added.id });
  } catch (error) {
    const refused = commandFailure(error);
    if (refused) return refused;
    throw error;
  }
}

/** The checks run in this order: method, key and client, key's rate, size, slots/turn, body, shape, bot, command. */
async function answer(request: Request): Promise<Response> {
  const started = await beginIngest({ key: bearerToken(request) ?? "" });
  if (started.kind === "unauthorized") return json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
  if (started.kind === "limited") return json(429, { error: "rate_limited" }, { "Retry-After": String(started.retryAfterSeconds) });
  const session = started.session;
  const contentType = request.headers.get("content-type") ?? "";
  const multipartType = /^multipart\/form-data(?:\s*;|$)/i.test(contentType);
  const jsonType = /^application\/json(?:\s*;|$)/i.test(contentType);
  if (!multipartType && !jsonType) return invalidBody({ input: "invalid" });
  const maxBytes = multipartType ? MAX_MULTIPART_BYTES : MAX_JSON_BYTES;
  const declared = declaredContentLength(request);
  if (declared !== null && declared > maxBytes) return json(413, { error: "too_large" });

  const release = userUploads.tryAcquire(`ingest:${session.keyId}`);
  if (release === null) return json(409, { error: "extraction_busy" });
  let leaveTurn: (() => void) | undefined;
  try {
    leaveTurn = await readTurns.take();
    let parsed: Parsed;
    if (multipartType) {
      let form: FormData;
      try {
        form = await readMultipart(request, { maxBytes, deadlineMs: BODY_DEADLINE_MS });
      } catch (error) {
        const refused = readFailure(error);
        if (refused) return refused;
        throw error;
      }
      parsed = await parseMultipart(form);
    } else {
      let body: Buffer;
      try {
        body = await readBoundedBody(request, MAX_JSON_BYTES, BODY_DEADLINE_MS);
      } catch (error) {
        const refused = readFailure(error);
        if (refused) return refused;
        throw error;
      }
      let jsonValue: unknown;
      try {
        jsonValue = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
      } catch {
        return invalidBody({ input: "invalid" });
      }
      parsed = parseJson(jsonValue);
    }
    return await add(session, parsed);
  } finally {
    leaveTurn?.();
    release();
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    return await answer(request);
  } catch (error) {
    console.error(`Ingest request failed: ${safeErrorCode(error)}`);
    return json(500, { error: "internal" });
  }
}

const methodNotAllowedHandler = methodNotAllowed;

export {
  methodNotAllowedHandler as DELETE,
  methodNotAllowedHandler as GET,
  methodNotAllowedHandler as HEAD,
  methodNotAllowedHandler as OPTIONS,
  methodNotAllowedHandler as PATCH,
  methodNotAllowedHandler as PUT,
};
