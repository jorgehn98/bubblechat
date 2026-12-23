import { getLocale } from "@/app/_chrome/chrome";
import { exportCsv } from "@/cores/catalogue";
import { ConflictError, isUuid } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { csvDownloadHeaders, delimiterFor } from "../_export";
import { catalogueHref, withNotice } from "../_query";

const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/** `GET /knowledge/catalogue/export?bot=<id>`: the bot's catalogue as a CSV download, for who can see the bot. */
export async function GET(request: Request): Promise<Response> {
  const { scope } = await requireScope({ routeHandler: true });
  const bot = new URL(request.url).searchParams.get("bot");
  if (!isUuid(bot)) return missing();
  try {
    const file = await exportCsv(scope, bot, { delimiter: delimiterFor(await getLocale()) });
    if (file === null) return missing();
    // Written as it is read; a cancelled download stops the reads, and a failed read fails the download.
    const { chunks } = file;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
      async cancel() {
        await chunks.return();
      },
    });
    return new Response(body, { headers: csvDownloadHeaders(file.filename) });
  } catch (error) {
    // Before the first import there are no columns to write: back to the page, which says so (a relative Location).
    if (error instanceof ConflictError && error.code === "no_columns") {
      return new Response(null, { status: 303, headers: { "Cache-Control": "no-store", Location: withNotice(catalogueHref({ bot }), { problem: error.code }) } });
    }
    throw error;
  }
}
