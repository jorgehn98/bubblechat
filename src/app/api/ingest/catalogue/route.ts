import { CATALOGUE_LIMITS, ImportFileError, type IngestCatalogueInput } from "@/cores/catalogue";
import { beginIngest, ingestCatalogue, IngestUnauthorizedError, type IngestSession } from "@/cores/ingest";
import { safeErrorCode } from "@/platform/db";
import { ConflictError, InvalidInputError, isUuid, NotFoundError } from "@/platform/domain";

import { json, methodNotAllowed } from "../../_lib/http";
import {
  BODY_DEADLINE_MS,
  declaredContentLength,
  InvalidMultipart,
  readMultipart,
  UploadTimeout,
  UploadTooLarge,
  uploadSlots,
} from "../../_lib/upload";
import { bearerToken } from "../../widget/_lib/request";

// The operator's automations update a bot's catalogue here (docs/guides/ingest-api.md). The key in
// `Authorization: Bearer` names the client; no cookie, no Origin, no CORS. Nothing of the key or body is logged.

const ENVELOPE_BYTES = 64 * 1024;
const MAX_MULTIPART_BYTES = CATALOGUE_LIMITS.maxBytes + ENVELOPE_BYTES;

const invalidBody = (fields: Record<string, string>) => json(400, { error: "invalid_body", fields });

type Parsed = { ok: true; value: IngestCatalogueInput } | { ok: false; fields: Record<string, string> };

function parseMultipart(form: FormData): Parsed {
  const fields = Object.create(null) as Record<string, string>;
  const allowed = new Set(["botId", "file", "refColumn"]);
  for (const key of form.keys()) {
    if (!allowed.has(key)) fields[key] = "unknown";
  }
  const botValues = form.getAll("botId");
  if (botValues.length === 0) fields.botId = "required";
  else if (botValues.length > 1 || typeof botValues[0] !== "string" || !isUuid(botValues[0])) fields.botId = "invalid";
  const fileValues = form.getAll("file");
  if (fileValues.length === 0) fields.file = "required";
  else if (fileValues.length > 1 || !(fileValues[0] instanceof File)) fields.file = "invalid";
  const refValues = form.getAll("refColumn");
  if (refValues.length > 1 || (refValues.length === 1 && typeof refValues[0] !== "string")) fields.refColumn = "invalid";
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  const file = fileValues[0] as File;
  const refColumn = refValues[0] as string | undefined;
  return {
    ok: true,
    value: {
      botId: botValues[0] as string,
      file: { name: file.name, source: { size: file.size, open: () => file.stream() } },
      ...(refColumn === undefined ? {} : { refColumn }),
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
  if (error instanceof ImportFileError) {
    if (error.code === "too_large") return json(413, { error: "too_large" });
    return json(422, { error: error.code, ...(error.line > 0 ? { line: error.line } : {}) });
  }
  if (error instanceof InvalidInputError) return invalidBody(error.fields);
  if (error instanceof ConflictError) {
    if (error.code === "catalogue_too_large") return json(422, { error: error.code });
    return json(409, { error: error.code });
  }
  if (error instanceof NotFoundError) return json(422, { error: "bot_not_found" });
  return null;
}

async function importCatalogue(session: IngestSession, parsed: Parsed): Promise<Response> {
  if (!parsed.ok) return invalidBody(parsed.fields);
  try {
    const result = await ingestCatalogue(session, parsed.value);
    if (result.kind === "blocked") {
      return json(422, { error: "import_blocked", errorCount: result.errorCount, errors: result.errors });
    }
    return json(200, { ...result.counts, durationMs: result.durationMs });
  } catch (error) {
    const refused = commandFailure(error);
    if (refused) return refused;
    throw error;
  }
}

/** The checks run in this order: method, key and client, key's rate, size, shared place, body, shape, bot, command. */
async function answer(request: Request): Promise<Response> {
  const started = await beginIngest({ key: bearerToken(request) ?? "" });
  if (started.kind === "unauthorized") return json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
  if (started.kind === "limited") return json(429, { error: "rate_limited" }, { "Retry-After": String(started.retryAfterSeconds) });
  const session = started.session;
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data(?:\s*;|$)/i.test(contentType)) return invalidBody({ input: "invalid" });
  const declared = declaredContentLength(request);
  if (declared !== null && declared > MAX_MULTIPART_BYTES) return json(413, { error: "too_large" });

  const release = uploadSlots.tryAcquire(`ingest:${session.keyId}`);
  if (release === null) return json(409, { error: "catalogue_busy" });
  try {
    let form: FormData;
    try {
      form = await readMultipart(request, { maxBytes: MAX_MULTIPART_BYTES, deadlineMs: BODY_DEADLINE_MS });
    } catch (error) {
      const refused = readFailure(error);
      if (refused) return refused;
      throw error;
    }
    return await importCatalogue(session, parseMultipart(form));
  } finally {
    release();
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    return await answer(request);
  } catch (error) {
    console.error(`Ingest catalogue request failed: ${safeErrorCode(error)}`);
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
