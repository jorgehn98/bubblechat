import { getLocale } from "@/app/_chrome/chrome";
import { AddDocumentError, addFile, KNOWLEDGE_LIMITS } from "@/cores/knowledge";
import { InvalidInputError, isUuid, NotFoundError } from "@/platform/domain";
import type { AddDocumentErrorCode } from "@/ui/templates/knowledge/AddDocumentDialog";

import { requireScope } from "../../../_auth/access";
import { documentsHref, INVALID_UPLOAD, NO_FILE } from "../../../knowledge/_view";
import { refusalPage } from "../../_refusal";
import { BODY_DEADLINE_MS, publicOrigin, readFormData, UploadTimeout, uploadVerdict } from "../../_upload";
import { readTurns, userUploads } from "./_intake";

/** The multipart envelope around the largest file: boundaries, the name and the bot field. */
const ENVELOPE_BYTES = 64 * 1024;

/** A relative Location: the panel can sit behind a proxy that hides its own origin. */
function back(botId: string, error?: string): Response {
  const extra = error === undefined ? undefined : { add: "file", error };
  return new Response(null, { status: 303, headers: { Location: documentsHref(botId, extra), "Cache-Control": "no-store" } });
}

const refuse = async (status: 400 | 403 | 404 | 411): Promise<Response> => refusalPage(status, "knowledge", await getLocale());

/**
 * Adds a file to a bot's knowledge. It is a route handler and not a Server Action because an
 * action caps its body at 1 MB, and /api stays outside the proxy, which buffers bodies. The
 * browser form posts here; everything the page needs to say comes back in the redirect.
 */
export async function POST(request: Request): Promise<Response> {
  const { scope } = await requireScope({ routeHandler: true });
  const verdict = uploadVerdict(
    { origin: request.headers.get("origin"), contentLength: request.headers.get("content-length") },
    { publicOrigin: publicOrigin(), maxBytes: KNOWLEDGE_LIMITS.maxUploadBytes + ENVELOPE_BYTES },
  );
  if (verdict === "forbidden") return refuse(403);
  const botId = new URL(request.url).searchParams.get("bot");
  if (!isUuid(botId)) return refuse(404);
  if (verdict === "length_required") return refuse(411);
  if (verdict === "too_large") return back(botId, "too_large");

  // One upload at a time per user; the rest of the panel's uploads wait their turn to be read, without their body being
  // read, and are not refused: a PDF or DOCX is then stored and read by the extraction queue (KNO-D2).
  const release = userUploads.tryAcquire(scope.userId);
  if (release === null) return back(botId, "extraction_busy");
  let leaveTurn: (() => void) | undefined;
  try {
    leaveTurn = await readTurns.take();
    let form: FormData;
    try {
      form = await readFormData(request, BODY_DEADLINE_MS);
    } catch (error) {
      // A body that stalls frees its turn and is told it took too long (the closest text the dialog has).
      if (error instanceof UploadTimeout) return back(botId, "extraction_timeout");
      // Not a multipart body.
      return refuse(400);
    }
    const file = form.get("file");
    if (!(file instanceof File)) return refuse(400);
    // The form is not validated by the browser: with no file chosen it posts an empty part with no name.
    if (file.name === "") return back(botId, NO_FILE);

    try {
      await addFile(scope, { botId, file: { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } });
    } catch (error) {
      if (error instanceof NotFoundError) return refuse(404);
      // Typed against the template's codes: a code the core adds that the dialog has no text for fails the build.
      if (error instanceof AddDocumentError) return back(botId, error.code satisfies AddDocumentErrorCode);
      if (error instanceof InvalidInputError) return back(botId, INVALID_UPLOAD);
      throw error;
    }
    return back(botId);
  } finally {
    leaveTurn?.();
    release();
  }
}
