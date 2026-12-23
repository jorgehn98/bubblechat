import { getLocale } from "@/app/_chrome/chrome";
import { CATALOGUE_LIMITS, ImportFileError, previewImport } from "@/cores/catalogue";
import { ConflictError, InvalidInputError, isUuid, NotFoundError } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { importHref } from "../../../knowledge/catalogue/_query";
import { refusalPage } from "../../_refusal";
import { uploadSlots } from "../../_slots";
import { BODY_DEADLINE_MS, publicOrigin, readFormData, UploadTimeout, uploadVerdict } from "../../_upload";

/** The multipart envelope around the file: boundaries and the other fields. */
const ENVELOPE_BYTES = 64 * 1024;

/** The file name kept for display. */
const MAX_NAME_CHARS = 200;

const headers = { "Cache-Control": "no-store" };
const refuse = async (status: 400 | 403 | 404 | 411) => refusalPage(status, "catalogue", await getLocale());
// A relative Location: the Host header is the client's to choose, the path is ours.
const see = (location: string) => new Response(null, { status: 303, headers: { ...headers, Location: location } });

/**
 * `POST /api/catalogue/import?bot=<id>`, the CSV upload of the import's first step. It is a route
 * handler and not a Server Action because actions cap their body at 1 MB; the `api/` prefix keeps
 * it outside the proxy, which buffers bodies. The multipart body is read by the platform into one `File`
 * (at most the 20 MB limit); the core parses it from its stream and keeps a page of lines in memory, not the file's rows. The answer is always a redirect to the import page:
 * the preview, or the file step with the reason the file was refused. The bot is in the query so
 * that the checks that come before the body can answer with it.
 */
export async function POST(request: Request): Promise<Response> {
  const { scope } = await requireScope({ routeHandler: true });
  const verdict = uploadVerdict(
    { origin: request.headers.get("origin"), contentLength: request.headers.get("content-length") },
    { publicOrigin: publicOrigin(), maxBytes: CATALOGUE_LIMITS.maxBytes + ENVELOPE_BYTES },
  );
  if (verdict === "forbidden") return refuse(403);
  const bot = new URL(request.url).searchParams.get("bot");
  if (!isUuid(bot)) return refuse(404);
  if (verdict === "length_required") return refuse(411);
  if (verdict === "too_large") return see(importHref({ bot, error: "too_large" }));

  // Reading and parsing a file is what costs memory: only a few at a time, and the rest are told to
  // come back without their body being read.
  // One place per user, so that one account cannot hold them all.
  const release = uploadSlots.tryAcquire(scope.userId);
  if (release === null) return see(importHref({ bot, error: "busy" }));
  try {
    let file: FormDataEntryValue | null;
    try {
      file = (await readFormData(request, BODY_DEADLINE_MS)).get("file");
    } catch (error) {
      // A body that stalls frees the place and is told to try again ("busy", the code of this step with that wording).
      if (error instanceof UploadTimeout) return see(importHref({ bot, error: "busy" }));
      // Not a multipart body.
      return refuse(400);
    }
    if (!(file instanceof File)) return see(importHref({ bot, error: "empty_file" }));
    if (file.size > CATALOGUE_LIMITS.maxBytes) return see(importHref({ bot, error: "too_large" }));

    try {
      // The name is only kept for display: the core caps what it stores, but not what it reads.
      const name = file.name.slice(0, MAX_NAME_CHARS);
      // The file is handed over as a stream the core reads twice, in pieces: no copy of it is made here (CAT-D17).
      const preview = await previewImport(scope, { botId: bot, file: { name, source: { size: file.size, open: () => file.stream() } } });
      return see(importHref({ bot, importId: preview.importId }));
    } catch (error) {
      if (error instanceof ImportFileError) return see(importHref({ bot, error: error.code, line: error.line }));
      if (error instanceof NotFoundError) return refuse(404);
      // Another import of the bot holds its lock: come back in a moment, like any other "busy".
      if (error instanceof ConflictError && error.code === "catalogue_busy") return see(importHref({ bot, error: "busy" }));
      // What the core refuses in the file's shape is a file problem, never a server error.
      if (error instanceof InvalidInputError) return see(importHref({ bot, error: "empty_file" }));
      throw error;
    }
  } finally {
    release();
  }
}
